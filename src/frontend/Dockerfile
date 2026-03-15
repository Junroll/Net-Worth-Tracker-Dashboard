# syntax=docker/dockerfile:1
FROM node:20-alpine

WORKDIR /app

# Copy dependency graphs
COPY package*.json ./

# Install dependencies cleanly
RUN npm ci

# Copy source
COPY . .

# Expose Vite Port
EXPOSE 5173

# Start development server
CMD ["npm", "run", "dev", "--", "--host"]
