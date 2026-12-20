# syntax=docker/dockerfile:1
FROM python:3.13-slim
WORKDIR /app

# Keep Linux dependencies outside the development bind mount.
ENV UV_PROJECT_ENVIRONMENT=/opt/lumen-venv \
    UV_NO_CACHE=1 \
    PATH="/opt/lumen-venv/bin:$PATH"
RUN pip install --no-cache-dir uv
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project

COPY app ./app
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
