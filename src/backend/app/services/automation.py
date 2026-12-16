import asyncio
import os
from playwright.async_api import async_playwright

async def run_bank_sync(headless: bool = True) -> float:
    """
    Spins up Playwright to scrape the Mock Bank Page.
    Navigates to the frontend demo page and extracts the balance.
    """
    # Use the docker service name if running in docker and headless, 
    # but fallback to localhost if developing natively
    # If PLAYWRIGHT_FRONTEND_URL is provided, use that.
    target_url = os.environ.get("PLAYWRIGHT_FRONTEND_URL", "http://frontend:5173/demo")
    
    # If running natively, frontend isn't reachable via 'frontend:5173'
    # but we will assume localhost for native
    if "frontend" in target_url and headless is False:
       target_url = "http://localhost:5173/demo" 
    
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=headless)
        page = await browser.new_page()
        
        # Buffer delay for presentation talking points
        if not headless:
            await asyncio.sleep(3)
        
        try:
            # Add a slight delay just to simulate a heavy processing task 
            await page.goto(target_url, wait_until="networkidle")
            
            # Additional wait to make the headed mode demo visible for a few seconds
            if not headless:
                await asyncio.sleep(2)
            
            balance_text = await page.inner_text("#total-balance")
            
            if not headless:
                await asyncio.sleep(1) # See the result before it closes
                
            # Clean up '$5,020.05' -> 5020.05
            clean_str = balance_text.replace("$", "").replace(",", "")
            balance = float(clean_str)
            
        except Exception as e:
            await browser.close()
            raise Exception(f"Failed to scrape bank data: {e}")
            
        finally:
            await browser.close()
            
        return balance
