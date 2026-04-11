import json
import logging
from typing import Optional
from datetime import datetime, timedelta
from cachetools import TTLCache

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
import httpx

from app.database import get_db
from app.models.chat import ChatSession, ChatMessage, ChatRole
from app.schemas.chat import ChatSessionResponse, ChatMessageResponse, ChatSessionCreate, ChatSessionUpdate, ChatCompletionRequest
from app.routes.ledger import get_ledger_context_for_llm, update_ledger_item
from app.models.ledger import LedgerItem, LedgerItemType
from app.schemas.ledger import LedgerItemUpdate
from app.models.transaction import Transaction, TradeType
from app.routes.transactions import create_transaction, delete_transaction
from app.schemas.transaction import TransactionCreate
from app.services.calc import calculate_debt_paydown

router = APIRouter()
logger = logging.getLogger(__name__)

OLLAMA_URL = "http://host.docker.internal:11434"
MODEL = "gemma4:e2b"
# Assuming the user has a fixed ID for development as per ledger.py handling
CURRENT_USER_ID = 1

_dashboard_summary_cache = TTLCache(maxsize=1, ttl=3600)

def list_sessions(db: Session):
    return db.query(ChatSession).filter(ChatSession.user_id == CURRENT_USER_ID).order_by(ChatSession.updated_at.desc()).all()

@router.get("/sessions", response_model=list[ChatSessionResponse])
def get_sessions(db: Session = Depends(get_db)):
    return list_sessions(db)

@router.post("/sessions", response_model=ChatSessionResponse)
def create_session(session: ChatSessionCreate, db: Session = Depends(get_db)):
    db_session = ChatSession(user_id=CURRENT_USER_ID, title=session.title)
    db.add(db_session)
    db.commit()
    db.refresh(db_session)
    return db_session

@router.delete("/sessions/{session_id}")
def delete_session(session_id: int, db: Session = Depends(get_db)):
    session = db.query(ChatSession).filter(ChatSession.id == session_id, ChatSession.user_id == CURRENT_USER_ID).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    
    db.delete(session)
    db.commit()
    return {"status": "success", "message": "Session deleted"}

@router.patch("/sessions/{session_id}", response_model=ChatSessionResponse)
def update_session(session_id: int, update_data: ChatSessionUpdate, db: Session = Depends(get_db)):
    session = db.query(ChatSession).filter(ChatSession.id == session_id, ChatSession.user_id == CURRENT_USER_ID).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
    
    session.title = update_data.title
    db.commit()
    db.refresh(session)
    return session

@router.get("/sessions/{session_id}/messages", response_model=list[ChatMessageResponse])
def get_session_messages(session_id: int, db: Session = Depends(get_db)):
    messages = db.query(ChatMessage).filter(
        ChatMessage.session_id == session_id,
        ChatMessage.session.has(user_id=CURRENT_USER_ID)
    ).order_by(ChatMessage.created_at.asc()).all()
    if not messages:
        # Check if session exists
        session = db.query(ChatSession).filter(ChatSession.id == session_id, ChatSession.user_id == CURRENT_USER_ID).first()
        if not session:
            raise HTTPException(status_code=404, detail="Session not found")
    return messages

async def proxy_ollama_stream(payload: dict, db: Session, session_id: int):
    # Establish connection to Ollama generator
    async with httpx.AsyncClient(timeout=120.0) as client:
        async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json=payload) as response:
            full_response = []
            async for chunk in response.aiter_lines():
                if chunk:
                    yield f"data: {chunk}\n\n"
                    try:
                        chunk_data = json.loads(chunk)
                        if "message" in chunk_data and "content" in chunk_data["message"]:
                            full_response.append(chunk_data["message"]["content"])
                    except BaseException:
                        pass
            
            # Streaming done, save response
            text = "".join(full_response)
            db_msg = ChatMessage(session_id=session_id, role=ChatRole.ASSISTANT, content=text)
            db.add(db_msg)
            db.commit()


def get_available_tools():
    # Simple registry of tools.
    return [
        {
            "type": "function",
            "function": {
                "name": "get_detailed_net_worth",
                "description": "Get detailed net worth breakdown, including specific assets, liabilities, and goals.",
                "parameters": {
                    "type": "object",
                    "properties": {},
                    "required": []
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "calculate_debt_payoff",
                "description": "Project the optimal timeline to pay off debts using either SNOWBALL or AVALANCHE strategy.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "strategy": {
                            "type": "string",
                            "enum": ["SNOWBALL", "AVALANCHE"],
                            "description": "The math strategy to utilize."
                        },
                        "extra_monthly_payment": {
                            "type": "number",
                            "description": "Additional money per month to put towards the debt."
                        }
                    },
                    "required": ["strategy"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "add_transaction",
                "description": "Adds a new transaction record (buy, sell, deposit, withdraw) to a specific ledger item/account. Use this to add money or subtract money.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "asset_name": {
                            "type": "string",
                            "description": "A fuzzy name of the asset/account."
                        },
                        "trade_type": {
                            "type": "string",
                            "enum": ["BUY", "SELL", "DEPOSIT", "WITHDRAW"],
                            "description": "The type of trade."
                        },
                        "shares": {
                            "type": "number",
                            "description": "The number of shares (for equity/crypto) or exact dollar amount (for cash deposits)."
                        },
                        "total_value": {
                            "type": "number",
                            "description": "The total dollar value of the transaction (e.g. '$1000 of BTC')."
                        },
                        "price": {
                            "type": "number",
                            "description": "The price per share/unit. Required for equity/crypto if total_value is used."
                        },
                        "date": {
                            "type": "string",
                            "description": "The date of the transaction (ISO format YYYY-MM-DD). If not provided, it defaults to today."
                        }
                    },
                    "required": ["asset_name", "trade_type"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "delete_transaction",
                "description": "Deletes a transaction record by its ID. (NOTE: Manual UI does not support 'updating' a transaction. It only supports creating and deleting.)",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "integer",
                            "description": "The ID of the transaction to delete."
                        }
                    },
                    "required": ["id"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "update_account",
                "description": "Updates an account balance or information.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "asset_name": {
                            "type": "string",
                            "description": "A fuzzy name of the asset/account to update."
                        },
                        "value": {
                            "type": "number",
                            "description": "The new account balance/value."
                        }
                    },
                    "required": ["asset_name", "value"]
                }
            }
        },
        {
            "type": "function",
            "function": {
                "name": "change_interest_rate",
                "description": "Changes the interest rate for a specific account/liability.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "asset_name": {
                            "type": "string",
                            "description": "A fuzzy name of the liability or account to update."
                        },
                        "rate": {
                            "type": "number",
                            "description": "The new interest rate."
                        }
                    },
                    "required": ["asset_name", "rate"]
                }
            }
        }
    ]

def execute_tool(name: str, arguments: dict, db: Session):
    if name == "get_detailed_net_worth":
        return get_ledger_context_for_llm(db)
    
    elif name == "calculate_debt_payoff":
        strategy = arguments.get("strategy", "SNOWBALL")
        extra_payment = arguments.get("extra_monthly_payment", 0)
        items = db.query(LedgerItem).filter(LedgerItem.user_id == CURRENT_USER_ID, LedgerItem.is_liability == 1).all()
        liabilities = []
        for i in items:
            liabilities.append({
                "id": i.id,
                "name": i.name,
                "value": i.value,
                "attributes": i.attributes or {}
            })
        calc_result = calculate_debt_paydown(liabilities, strategy, extra_payment)
        return calc_result.get("summary", {})
        
    elif name == "add_transaction":
        asset_name = arguments.get("asset_name")
        trade_type = arguments.get("trade_type", "DEPOSIT").upper()
        shares = arguments.get("shares")
        total_value = arguments.get("total_value")
        price = arguments.get("price")
        date_str = arguments.get("date")
        
        item = db.query(LedgerItem).filter(
            LedgerItem.user_id == CURRENT_USER_ID,
            LedgerItem.name.ilike(f"%{asset_name}%")
        ).first()
        
        if not item:
            return {"status": "error", "message": f"Asset '{asset_name}' not found."}

        # Logic to handle flexible input
        is_market_asset = item.category in (LedgerItemType.EQUITY, LedgerItemType.CRYPTO)
        
        # 1. Determine the effective price
        final_price = 1.0
        if price is not None:
            final_price = float(price)
        elif is_market_asset:
            # Market assets MUST have a price provided to ensure accuracy.
            # We only allow missing price if both total_value and shares are provided to derive it.
            if total_value is not None and shares is not None and float(shares) != 0:
                final_price = float(total_value) / float(shares)
            else:
                return {"status": "error", "message": f"A transaction price is required for market asset {item.name}. Please ask the user for the price to ensure accuracy."}
        else:
            # Non-market assets (Cash, etc.) default to 1.0
            final_price = 1.0

        # 2. Determine the shares/quantity
        final_shares = 0.0
        if shares is not None:
            final_shares = float(shares)
        elif total_value is not None:
            if final_price <= 0:
                return {"status": "error", "message": "Price must be greater than 0 to calculate shares from total value."}
            final_shares = float(total_value) / final_price
        else:
            return {"status": "error", "message": "Insufficient information. Please provide either 'shares' (quantity) or 'total_value' (dollar amount)."}

        # 3. Validation for market assets
        if is_market_asset and (final_price <= 1.0001) and (item.category == LedgerItemType.CRYPTO or item.category == LedgerItemType.EQUITY):
             # This is a safety check to ensure we aren't using a default 1.0 price for something that definitely needs one
             return {"status": "error", "message": f"A valid market price is required for {item.name}. (Detected price: ${final_price})"}
            
        # Handle date parsing
        trx_date = datetime.utcnow()
        if date_str:
            try:
                # Basic YYYY-MM-DD support
                if len(date_str) == 10:
                    trx_date = datetime.fromisoformat(date_str)
                else:
                    # Fallback for full ISO
                    trx_date = datetime.fromisoformat(date_str.replace('Z', '+00:00'))
            except Exception:
                pass

        new_trx_data = TransactionCreate(
            ledger_item_id=item.id,
            trade_type=trade_type if hasattr(TradeType, trade_type) else "BUY",
            shares=float(final_shares),
            price=float(final_price),
            date=trx_date
        )
        
        try:
            create_transaction(new_trx_data, db=db)
            return {
                "status": "success", 
                "message": f"Successfully processed {trade_type} of {final_shares} units of {item.name} at ${final_price:.2f}.",
                "details": {
                    "asset": item.name,
                    "quantity": final_shares,
                    "price": final_price,
                    "type": trade_type
                }
            }
        except Exception as e:
            return {"status": "error", "message": str(e)}

    elif name == "delete_transaction":
        trx_id = arguments.get("id")
        try:
            delete_transaction(trx_id, db=db)
            return {"status": "success", "message": "Transaction deleted"}
        except Exception as e:
            return {"status": "error", "message": str(e)}

    elif name == "update_account":
        asset_name = arguments.get("asset_name")
        value = arguments.get("value")
        item = db.query(LedgerItem).filter(
            LedgerItem.user_id == CURRENT_USER_ID,
            LedgerItem.name.ilike(f"%{asset_name}%")
        ).first()
        if item:
            item.value = value
            db.commit()
            return {"status": "success", "message": f"Account '{item.name}' updated to {value}"}
        return {"status": "error", "message": "Item not found"}

    elif name == "change_interest_rate":
        asset_name = arguments.get("asset_name")
        rate = arguments.get("rate")
        item = db.query(LedgerItem).filter(
            LedgerItem.user_id == CURRENT_USER_ID,
            LedgerItem.name.ilike(f"%{asset_name}%")
        ).first()
        if item:
            from sqlalchemy.orm.attributes import flag_modified
            attrs = dict(item.attributes or {})
            if "apy" in attrs:
                attrs["apy"] = float(rate)
            elif "interest_rate_apr" in attrs:
                attrs["interest_rate_apr"] = float(rate)
            else:
                attrs["interest_rate"] = float(rate)
            item.attributes = attrs
            flag_modified(item, "attributes")
            db.add(item)
            db.commit()
            return {"status": "success", "message": f"Interest rate for '{item.name}' updated to {rate}%"}
        return {"status": "error", "message": "Item not found"}

    return {"error": f"Tool '{name}' not found"}

@router.post("/completions/stream")
async def chat_completion(request: ChatCompletionRequest, db: Session = Depends(get_db)):
    if not request.session_id:
        db_session = ChatSession(user_id=CURRENT_USER_ID, title=request.message[:30])
        db.add(db_session)
        db.commit()
        db.refresh(db_session)
        session_id = db_session.id
    else:
        session_id = request.session_id

    # Validate session
    session = db.query(ChatSession).filter(ChatSession.id == session_id, ChatSession.user_id == CURRENT_USER_ID).first()
    if not session:
        raise HTTPException(status_code=404, detail="Session not found")
        
    # Save user message
    user_msg = ChatMessage(session_id=session_id, role=ChatRole.USER, content=request.message)
    db.add(user_msg)
    db.commit()
    
    # Get recent messages
    messages = db.query(ChatMessage).filter(ChatMessage.session_id == session_id).order_by(ChatMessage.created_at.asc()).all()
    chat_history = [{"role": msg.role.value, "content": msg.content} for msg in messages][-10:]

    async def generator():
        base_context = get_ledger_context_for_llm(db)
        system_msg = {
            "role": "system",
            "content": "You are a specialized tool-calling agent for a financial portfolio. Your task is to extract transaction details and call the appropriate tools.\n"
                       "CRITICAL RULES:\n"
                       "1. You MUST call the `add_transaction` tool if the user implies a balance change (buy, sell, deposit, withdraw, etc). DO NOT process transactions via text alone.\n"
                       "2. If the user says 'all' (e.g., 'sold all my BTC'), look up their holdings in the FINANCIAL CONTEXT below to find the exact quantity for the `shares` parameter.\n"
                       "3. If critical information is missing for a transaction, DO NOT call the tool. Ask the user for details.\n"
                       "4. If the user asks for an 'overview', 'summary', or 'how much' they have, you MUST call `get_detailed_net_worth` to ensured you have the absolute latest ground-truth data.\n"
                       "5. NEVER assume or reuse details from previous messages unless specifically instructed.\n"
                       f"FINANCIAL CONTEXT: {json.dumps(base_context)}"
        }
        
        layer_1_history = [system_msg] + chat_history

        # Layer 1: gemma4 (Check for tools)
        tools = get_available_tools()
        
        layer_1_payload = {
            "model": MODEL,
            "messages": layer_1_history,
            "tools": tools,
            "stream": False
        }

        async with httpx.AsyncClient(timeout=30.0) as client:
            try:
                r = await client.post(f"{OLLAMA_URL}/api/chat", json=layer_1_payload)
                r.raise_for_status()
                layer_1_res = r.json()
            except BaseException as e:
                logger.error(f"Error calling gemma4 tool layer: {e}")
                layer_1_res = {} # Fallback

        tool_calls = layer_1_res.get("message", {}).get("tool_calls", [])
        
        layer_2_messages = list(chat_history)
        if tool_calls:
            # Record the assistant's tool call invocation first
            db_ast_msg = ChatMessage(session_id=session_id, role=ChatRole.ASSISTANT, content=None, tool_calls=tool_calls)
            db.add(db_ast_msg)
            
            tool_results_text = "The system executed the following tools:\n"
            for tc in tool_calls:
                tool_name = tc["function"]["name"]
                tool_args = tc["function"].get("arguments", {})
                
                # YIELD EVENT TO UI
                yield f"data: {json.dumps({'type': 'tool_start', 'tool_name': tool_name})}\n\n"

                try:
                    tool_output = execute_tool(tool_name, tool_args, db)
                except Exception as e:
                    tool_output = {"error": str(e)}
                    
                tool_results_text += f"- Tool {tool_name} returned: {json.dumps(tool_output)}\n"
                
                # Record tool response in DB with name embedded
                stored_content = json.dumps({"tool_name": tool_name, "result": tool_output})
                db_tool_msg = ChatMessage(session_id=session_id, role=ChatRole.TOOL, content=stored_content)
                db.add(db_tool_msg)
            db.commit()
            
            # Guide the generation model with the tool context
            # Recalculate context since tools might have updated DB
            db.expire_all()
            updated_context = get_ledger_context_for_llm(db)
            layer_2_messages.insert(0, {
                "role": "system",
                "content": f"You are a helpful financial assistant.\n"
                           f"IMPORTANT: The financial context below reflects the state **AFTER** the successful execution of your tools: {json.dumps(updated_context)}.\n"
                           f"{tool_results_text}\n"
                           "STRICT RULE: NEVER tell the user a transaction has been processed, added, or updated unless you see a SUCCESS message from a tool in the context above.\n"
                           "INSTRUCTION FOR TRANSACTIONS: Provide a visually rich summary using a Markdown table (Asset, Action, Quantity, Price, Total Value). Use **bolding** for currency.\n"
                           "INSTRUCTION FOR OVERVIEWS: If the user is asking for an overview or summary of their holdings, you MUST provide a comprehensive Markdown table with columns for Asset, Holdings, Current Price, and Total Value. Do NOT be vague; report the exact numbers from the context. Use a professional and analytical tone.\n"
                           "Use clear mathematical notation (LaTeX) for asset names (e.g. $\\text{VOO}$) and formulas when helpful."
            })

        # Apply base context if no context-building tool was called
        if not tool_calls:
            layer_2_messages.insert(0, {
                "role": "system",
                "content": f"You are a helpful financial assistant. Here is the current financial context: {json.dumps(base_context)}"
            })
            # APPEND strict instruction at the end to prevent hallucinations
            layer_2_messages.append({
                "role": "system",
                "content": "STRICT REMINDER: NO financial tools were called for this turn. You have NOT updated accounts or processed any transactions. If the user asked for a change, you MUST explain that you couldn't process it and ask for the missing details (shares, price, etc). DO NOT pretend the transaction succeeded."
            })

        # Layer 2: gemma4 (Generate response)
        layer_2_payload = {
            "model": MODEL,
            "messages": layer_2_messages,
            "stream": True
        }

        async with httpx.AsyncClient(timeout=120.0) as client:
            async with client.stream("POST", f"{OLLAMA_URL}/api/chat", json=layer_2_payload) as response:
                full_response = []
                async for chunk in response.aiter_lines():
                    if chunk:
                        yield f"data: {chunk}\n\n"
                        try:
                            chunk_data = json.loads(chunk)
                            if "message" in chunk_data and "content" in chunk_data["message"]:
                                full_response.append(chunk_data["message"]["content"])
                        except BaseException:
                            pass
                
                # Streaming done, save response
                text = "".join(full_response)
                db_msg = ChatMessage(session_id=session_id, role=ChatRole.ASSISTANT, content=text)
                db.add(db_msg)
                db.commit()

    return StreamingResponse(generator(), media_type="text/event-stream")

@router.get("/summary")
async def get_dashboard_summary(force: bool = False, db: Session = Depends(get_db)):
    global _dashboard_summary_cache
    
    # Return cached summary if it exists and we aren't forcing a refresh
    if not force and "data" in _dashboard_summary_cache:
        cache = _dashboard_summary_cache["data"]
        return {"summary": cache["summary"], "generated_at": cache["generated_at"]}
    
    # Reset cache if forcing
    if force:
        _dashboard_summary_cache.clear()

    db.expire_all()
    base_context = get_ledger_context_for_llm(db)
    payload = {
        "model": MODEL,
        "messages": [
            {
                "role": "system",
                "content": f"Provide exactly one sentence summarizing this financial state context: {json.dumps(base_context)}"
                "There should be no markdown formatting, no newlines, and it should be concise and human-friendly."
            },
            {
                "role": "user",
                "content": "Give me my financial 1-sentence summary for today."
            }
        ],
        "stream": False
    }
    
    async with httpx.AsyncClient(timeout=30.0) as client:
        try:
            r = await client.post(f"{OLLAMA_URL}/api/chat", json=payload)
            r.raise_for_status()
            res = r.json()
            content = res.get("message", {}).get("content", "Financial summary unavailable.")
            
            generated_at = datetime.utcnow().isoformat() + "Z"
            _dashboard_summary_cache["data"] = {"summary": content, "generated_at": generated_at}
            return {"summary": content, "generated_at": generated_at}
        except BaseException as e:
            return {"summary": "Unable to connect to AI for summary."}