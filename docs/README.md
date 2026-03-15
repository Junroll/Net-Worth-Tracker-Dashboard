# Net Worth Tracker

A comprehensive net worth tracking dashboard with interactive elements, real-time data fetching, and a beautiful UI.

## Getting Started

To run the application locally, you'll need to start both the backend server and the frontend client.

### 1. Start the Backend

The backend is built with FastAPI and runs on port 8000:
```bash
cd src/backend
source venv/bin/activate
uvicorn app.main:app --reload --port 8000
```

### 2. Start the Frontend

The frontend is a React application built with Vite:
```bash
cd src/frontend
npm run dev
```

The application will be available at `http://localhost:5173`.

## Documentation

For more information on configuring the interactive features (like the Magic Bento dashboard), please see the detailed guides in the `/docs` directory:
- [UI Configuration Guide](docs/ui_configuration.md)
