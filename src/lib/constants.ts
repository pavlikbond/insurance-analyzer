// In production the SPA is served by the API server itself, so use same-origin URLs
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || (import.meta.env.PROD ? "/api" : "http://localhost:3001/api");
export const AUTH_BASE_URL = import.meta.env.VITE_AUTH_BASE_URL || (import.meta.env.PROD ? window.location.origin : "http://localhost:3001");
