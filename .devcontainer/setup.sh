#!/bin/bash
set -e

echo "Setting up Devcontainer environment..."

# Setup Backend
cd "src/backend"
echo "Installing uv..."
curl -LsSf https://astral.sh/uv/install.sh | sh
export PATH="$HOME/.cargo/bin:$PATH"

echo "Syncing Python dependencies..."
uv sync
cd ../..

# Setup Frontend
cd "src/frontend"
echo "Installing Node dependencies..."
npm install
cd ../..

echo "Setup complete! You can start the backend with 'cd src/backend && uv run uvicorn app.main:app --reload --port 8000' and the frontend with 'cd src/frontend && npm run dev'."
