import json
import logging
import httpx
from sqlalchemy.orm import Session
from fastapi import BackgroundTasks
from fastapi.encoders import jsonable_encoder
from app.models.chat import ChatRole, ChatMessage
from .llm_registry import get_llm_tool_registry
from .tools.llm_account_tools import (
    handle_create_account, 
    handle_update_account, 
    handle_change_interest_rate,
    handle_delete_ledger_item
)
from .tools.llm_transaction_tools import handle_add_transaction, handle_delete_transaction
from .tools.llm_analysis_tools import handle_get_net_worth, handle_debt_payoff
from .tools.llm_goal_tools import handle_create_goal, handle_update_goal, handle_delete_goal
from .tools.llm_task_tools import (
    handle_get_tasks,
    handle_create_task,
    handle_update_task,
    handle_delete_task
)

import os
logger = logging.getLogger(__name__)

# Fallback to localhost if host.docker.internal (docker-to-host) isn't available
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434" if os.name == 'posix' else "http://host.docker.internal:11434")
MODEL = "gemma4:e2b"

def execute_llm_tool(name: str, arguments: dict, db: Session, background_tasks: BackgroundTasks = None):
    """Dispatcher for the complete Business CRUD toolset using modern pattern matching."""
    match name:
        # Ledger
        case "get_detailed_net_worth":
            return handle_get_net_worth(db)
        case "create_new_asset_or_liability": # Renamed for semantic clarity
            return handle_create_account(arguments, db, background_tasks)
        case "update_account":
            return handle_update_account(arguments, db)
        case "change_interest_rate":
            return handle_change_interest_rate(arguments, db)
        case "delete_ledger_item":
            return handle_delete_ledger_item(arguments, db)
        
        # Transactions
        case "add_transaction":
            return handle_add_transaction(arguments, db)
        case "delete_transaction":
            return handle_delete_transaction(arguments, db)
        
        # Goals
        case "create_goal":
            return handle_create_goal(arguments, db)
        case "update_goal":
            return handle_update_goal(arguments, db)
        case "delete_goal":
            return handle_delete_goal(arguments, db)
        
        # Tasks
        case "get_tasks":
            return handle_get_tasks(arguments, db)
        case "create_task":
            return handle_create_task(arguments, db)
        case "update_task":
            return handle_update_task(arguments, db)
        case "delete_task":
            return handle_delete_task(arguments, db)
        
        # Analysis
        case "calculate_debt_payoff":
            return handle_debt_payoff(arguments, db)
            
        case _:
            return {"error": f"Tool '{name}' not found"}

async def run_llm_completion(session_id: int, user_message: str, chat_history: list, db: Session, background_tasks: BackgroundTasks = None):
    """
    Hardened Orchestration Logic (v3).
    Implements a High-Imperative, Multiple-Phase strategy to ensure data integrity and tool-discovery.
    """
    base_context = handle_get_net_worth(db)
    
    # --- RESTORED OG SYSTEM PROMPT ---
    # 1. PERSONA SWAP: Non-Assistant, Command-Only
    command_persona = (
        "You are the AUTOMATED LEDGER COMMAND SERVICE. You are NOT a conversational AI assistant.\n"
        "Your ONLY task is to detect financial actions and output tool calls.\n"
        "RULES:\n"
        "1. If the user asks for ANY kind of overview, list, summary, or report, you MUST call `get_detailed_net_worth`.\n"
        "2. If the user describes a buy, sell, deposit, or spend, you MUST call `add_transaction`.\n"
        "3. If `add_transaction` failed in history with an 'Asset Not Found' error, and the user provided setup info, you MUST call `create_new_asset_or_liability` FIRST.\n\n"
        "CRITICAL: Output ONLY a tool call. Do NOT explain. Do NOT make small talk.\n"
        f"LEDGER CONTEXT: {json.dumps(jsonable_encoder(base_context), default=str)}"
    )

    purged_history = []
    for msg in chat_history:
        content = msg.get("content") or ""
        # Keep tool calls and tool results, but purge AI refusals
        if msg["role"] == "assistant" and ("As an assistant" in content or "I cannot" in content):
            continue
        purged_history.append(msg)

    # 3. BOTTOM-LOADED ORDERING: History first, then Rules, then Current Message
    messages = purged_history + [{"role": "system", "content": command_persona}]
    
    tools = get_llm_tool_registry(include_params=True)

    # PASS 1: Execute Tools (Machine Pass)
    async with httpx.AsyncClient(timeout=60.0) as client:
        try:
            r = await client.post(f"{OLLAMA_URL}/api/chat", json={
                "model": MODEL, "messages": messages, "tools": tools, "stream": False
            })
            r.raise_for_status()
            res = r.json()
        except Exception as e:
            logger.error(f"Error in LLM tool pass: {e}")
            res = {}

    tool_calls = res.get("message", {}).get("tool_calls", [])
    
    layer_2_messages = list(chat_history)
    tool_results_text = "The system executed the following tools:\n"

    # --- UNIFIED ASSISTANT INSTRUCTIONS ---
    assistant_instructions = (
        "You are a helpful financial assistant.\n"
        "VISUAL STYLE RULES:\n"
        "1. OVERVIEWS: If the user asks for an overview, summary, or list of holdings, you MUST provide a comprehensive Markdown table with columns: Asset, Holdings, Current Price, and Total Value.\n"
        "2. TRANSACTIONS: Use Markdown tables for transaction summaries (Asset, Action, Qty, Price, Total).\n"
        "3. FORMATTING: Use **bolding** for currency. Use LaTeX (e.g. $\\text{VOO}$) for asset names.\n"
        "4. TONE: Professional and analytical. Avoid vagueness."
    )

    if tool_calls:
        db.add(ChatMessage(session_id=session_id, role=ChatRole.ASSISTANT, content=None, tool_calls=tool_calls))
        for tc in tool_calls:
            t_name = tc["function"]["name"]
            t_args = tc["function"].get("arguments", {})
            yield f"data: {json.dumps({'type': 'tool_start', 'tool_name': t_name})}\n\n"
            
            result = execute_llm_tool(t_name, t_args, db, background_tasks)
            readable_result = jsonable_encoder(result)
            tool_results_text += f"- Tool {t_name} returned: {json.dumps(readable_result, default=str)}\n"
            db.add(ChatMessage(session_id=session_id, role=ChatRole.TOOL, content=json.dumps({"tool_name": t_name, "result": readable_result}, default=str)))
        
        db.commit()
        db.expire_all()
        updated_context = handle_get_net_worth(db)
        
        layer_2_messages.insert(0, {
            "role": "system",
            "content": f"{assistant_instructions}\n\n"
                       f"IMPORTANT: Financial context reflects state **AFTER** tool execution: {json.dumps(jsonable_encoder(updated_context), default=str)}.\n"
                       f"{tool_results_text}\n"
                       "STRICT RULE: ONLY confirm success if a tool results indicate it above."
        })
    else:
        # NO TOOLS PATH
        layer_2_messages.insert(0, {
            "role": "system",
            "content": f"{assistant_instructions}\n\n"
                       f"CURRENT FINANCIAL CONTEXT: {json.dumps(jsonable_encoder(base_context), default=str)}"
        })
        layer_2_messages.append({
            "role": "system",
            "content": "STRICT REMINDER: NO tools were called. If the user asked for a change, you MUST explain that you couldn't process it. DO NOT pretend a transaction succeeded."
        })
        

    # FINAL STREAM
    async with httpx.AsyncClient(timeout=120.0) as client:
        async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json={
            "model": MODEL, "messages": layer_2_messages, "stream": True
        }) as response:
            full_response = []
            async for chunk in response.aiter_lines():
                if chunk:
                    yield f"data: {chunk}\n\n"
                    try:
                        chunk_data = json.loads(chunk)
                        if "message" in chunk_data and "content" in chunk_data["message"]:
                            full_response.append(chunk_data["message"]["content"])
                    except: pass
            
            text = "".join(full_response)
            db.add(ChatMessage(session_id=session_id, role=ChatRole.ASSISTANT, content=text))
            db.commit()
