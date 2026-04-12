from typing import List, Dict, Any

def get_llm_tool_registry(include_params: bool = True, specific_tools: List[str] = None) -> List[Dict[str, Any]]:
    """
    Defines all tools available to the LLM assistant.
    
    Args:
        include_params: If False, returns the 'Menu Mode' with empty parameter schemas to reduce context bloat.
        specific_tools: If provided, only returns the full specifications for the named tools.
    """
    all_tools = [
        # --- LEDGER / ASSETS ---
        {
            "name": "get_detailed_net_worth",
            "description": "Get detailed net worth breakdown, including specific assets, liabilities, and goals.",
            "parameters": {"type": "object", "properties": {}, "required": []}
        },
        {
            "name": "create_new_asset_or_liability",
            "description": "CRITICAL: Use this to add a NEW asset or liability to the portfolio base. If the user mentions a transaction for an unknown asset, you MUST use this tool to set it up first.",
            "parameters": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "category": {"type": "string"},
                    "initial_value": {"type": "number"},
                    "is_liability": {"type": "boolean"},
                    "ticker": {"type": "string"},
                    "holdings": {"type": "number"},
                    "purchase_price": {"type": "number"},
                    "date_purchased": {"type": "string"}
                },
                "required": ["name", "category"]
            }
        },
        {
            "name": "update_account",
            "description": "Updates an existing account balance.",
            "parameters": {
                "type": "object",
                "properties": {"asset_name": {"type": "string"}, "value": {"type": "number"}},
                "required": ["asset_name", "value"]
            }
        },
        {
            "name": "change_interest_rate",
            "description": "Updates the interest rate (APY/APR) for an account.",
            "parameters": {
                "type": "object",
                "properties": {"asset_name": {"type": "string"}, "rate": {"type": "number"}},
                "required": ["asset_name", "rate"]
            }
        },
        {
            "name": "delete_ledger_item",
            "description": "Deletes an asset or liability. EXTREME CAUTION: Requires explicit user confirmation.",
            "parameters": {
                "type": "object",
                "properties": {"asset_name": {"type": "string"}},
                "required": ["asset_name"]
            }
        },

        # --- TRANSACTIONS ---
        {
            "name": "add_transaction",
            "description": "Adds a buy, sell, deposit, or withdraw for an existing account.",
            "parameters": {
                "type": "object",
                "properties": {
                    "asset_name": {"type": "string"},
                    "trade_type": {"type": "string", "enum": ["BUY", "SELL", "DEPOSIT", "WITHDRAW"]},
                    "shares": {"type": "number"},
                    "total_value": {"type": "number"},
                    "price": {"type": "number"},
                    "date": {"type": "string"}
                },
                "required": ["asset_name", "trade_type"]
            }
        },
        {
            "name": "delete_transaction",
            "description": "Deletes a transaction by its ID.",
            "parameters": {
                "type": "object",
                "properties": {"id": {"type": "integer"}},
                "required": ["id"]
            }
        },

        # --- GOALS ---
        {
            "name": "create_goal",
            "description": "CRITICAL: Use this to establish a new financial goal or milestone. You have full authority to manage the user's goals.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "target_amount": {"type": "number"},
                    "target_date": {"type": "string"},
                    "goal_type": {"type": "string", "enum": ["TARGET_BALANCE", "LIABILITY_PAYDOWN"]},
                    "term_length": {"type": "string", "enum": ["SHORT_TERM", "LONG_TERM"]},
                    "linked_metric": {"type": "string", "enum": ["NET_WORTH", "TOTAL_ASSETS", "TOTAL_LIABILITIES"], "description": "Global metric to track against."},
                    "linked_item_id": {"type": "integer", "description": "ID of a specific asset or liability to link to."}
                },
                "required": ["title", "target_amount", "target_date", "goal_type", "term_length"]
            }
        },
        {
            "name": "update_goal",
            "description": "Updates an existing goal's target or type.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string", "description": "Original title to find the goal."},
                    "target_amount": {"type": "number"},
                    "target_date": {"type": "string"},
                    "goal_type": {"type": "string"},
                    "term_length": {"type": "string"},
                    "linked_metric": {"type": "string", "enum": ["NET_WORTH", "TOTAL_ASSETS", "TOTAL_LIABILITIES"]},
                    "linked_item_id": {"type": "integer"}
                },
                "required": ["title"]
            }
        },
        {
            "name": "delete_goal",
            "description": "Deletes a financial goal. Requires user confirmation.",
            "parameters": {
                "type": "object",
                "properties": {"title": {"type": "string"}},
                "required": ["title"]
            }
        },

        # --- TASKS / BILLS ---
        {
            "name": "get_tasks",
            "description": "Lists upcoming bills and financial tasks.",
            "parameters": {
                "type": "object",
                "properties": {
                    "show_completed": {"type": "boolean"},
                    "limit": {"type": "integer"}
                },
                "required": []
            }
        },
        {
            "name": "create_task",
            "description": "CRITICAL: Use this to add a new bill, reminder, or financial task to the user's schedule. This is your native way to manage their calendar/tasks.",
            "parameters": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "description": {"type": "string"},
                    "recurrence": {"type": "string", "enum": ["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY", "ONE_TIME"]},
                    "next_due": {"type": "string"},
                    "amount": {"type": "number"},
                    "asset_id": {"type": "integer"}
                },
                "required": ["title", "recurrence", "next_due"]
            }
        },
        {
            "name": "update_task",
            "description": "Updates a task or marks it as completed.",
            "parameters": {
                "type": "object",
                "properties": {
                    "id": {"type": "integer"},
                    "title": {"type": "string", "description": "Used for fuzzy lookup if ID is unknown."},
                    "next_due": {"type": "string"},
                    "completed": {"type": "boolean"},
                    "amount": {"type": "number"}
                },
                "required": ["title"]
            }
        },
        {
            "name": "delete_task",
            "description": "Deletes a task. Requires user confirmation.",
            "parameters": {
                "type": "object",
                "properties": {"id": {"type": "integer"}, "title": {"type": "string"}},
                "required": ["title"]
            }
        },

        # --- ANALYSIS ---
        {
            "name": "calculate_debt_payoff",
            "description": "Simulates optimal timelines for debt payoff.",
            "parameters": {
                "type": "object",
                "properties": {
                    "strategy": {"type": "string", "enum": ["SNOWBALL", "AVALANCHE"]},
                    "extra_monthly_payment": {"type": "number"}
                },
                "required": ["strategy"]
            }
        }
    ]

    result = []
    for tool in all_tools:
        # Filter by name if specific_tools provided
        if specific_tools and tool["name"] not in specific_tools:
            continue
            
        tool_entry = {
            "type": "function",
            "function": {
                "name": tool["name"],
                "description": tool["description"],
                "parameters": tool["parameters"] if include_params else {"type": "object", "properties": {}, "required": []}
            }
        }
        result.append(tool_entry)
        
    return result
