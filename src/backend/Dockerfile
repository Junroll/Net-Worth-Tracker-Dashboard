# syntax=docker/dockerfile:1
FROM python:3.13-slim

WORKDIR /app

# Install uv utility
RUN pip install --no-cache-dir uv

# Copy requirements and fetch
COPY pyproject.toml .
RUN uv sync
RUN uv run playwright install --with-deps chromium

# Copy application source
COPY . .

# Expose FastAPI port
EXPOSE 8000

# Run Uvicorn backend
CMD ["uv", "run", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
