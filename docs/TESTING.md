# Testing Documentation

This directory tracks the automated test coverage for the Net Worth Tracker application.

## Test Suites

### Add Assets and Liabilities (Frontend)

**Feature Context:** Allow users to add new Asset or Liability items to the dashboard using a multi-step modal (`AddItemModal`).

**Unit Tests (`tests/frontend/src/components/ui/test-AddItemModal-unit.jsx`)**
- Validates structural rendering.
- Prevents missing form fields (e.g. `baseType`, `category`, `name`, `value`).
- Confirms dynamic reset of form state when backtracking schemas (e.g. shifting from Asset -> Liability).

**Integration Tests (`tests/frontend/src/components/ui/test-AddItemModal-integration.jsx`)**
- Simulates complete end-to-end data entry for deep nested schemas (e.g. Vehicles requiring make/model).
- Mocks API endpoints to intercept the payload and ensure successful completion triggers the `onSuccess` callback.
- Simulates `400 Bad Request` backend rejections to ensure graceful failure states surface within the UI rather than crashing the component logic.

**Component Unit Tests (`tests/frontend/src/components/ui/test-Stepper-unit.jsx`)**
- Tests asynchronous validation gates blocking step progression for the `Stepper` wrapper.
- Confirms chronological rendering.

**API Hook Unit Tests (`tests/frontend/src/lib/test-api-unit.js`)**
- Tests payload injection routing to the `/ledger/` POST endpoint.
- Validates the exposure of the `refresh()` function attached to `useMarketData` upon successful responses.