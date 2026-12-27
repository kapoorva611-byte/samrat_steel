import { ApiError } from "./api";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import AppStatus from "./components/AppStatus";
import App from "./App";
import { AuthProvider } from "./auth";
import "@fontsource/ibm-plex-sans/400.css";
import "@fontsource/ibm-plex-sans/500.css";
import "@fontsource/ibm-plex-sans/600.css";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    mutations: { networkMode: "always", retry: false },
    queries: {
      refetchInterval: q => ["stock-summary", "stock-levels", "availability", "stock-availability", "stock", "dashboard", "products"].includes(String(q.queryKey[0])) ? 30000 : false,
      retry: (failures, error) => failures < 1 && (!(error instanceof ApiError) || error.status >= 500),
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <AppStatus />
          <App />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
