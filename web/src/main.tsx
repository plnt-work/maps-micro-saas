import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@radix-ui/react-tooltip";

import Atlas from "./pages/Atlas";
import Console from "./pages/Console";
import Onboard from "./pages/Onboard";
import Operator from "./pages/Operator";
import Privacy from "./pages/Privacy";
import YourPage from "./pages/YourPage";

// Order matters: tokens defines CSS custom properties consumed by both
// Tailwind's @theme block and the legacy styles.css aliases.
import "./styles/tokens.css";
import "./styles/tailwind.css";
import "./styles.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={250}>
        <BrowserRouter>
          <Routes>
            <Route index element={<Navigate to="/atlas" replace />} />
            <Route path="atlas" element={<Atlas />} />
            <Route path="console" element={<Console />} />
            <Route path="onboard" element={<Onboard />} />
            <Route path="operator" element={<Operator />} />
            <Route path="privacy" element={<Privacy />} />
            <Route path="your-page" element={<YourPage />} />
            {/* A business's own link: example.com/sanjeevani. */}
            <Route path=":slug" element={<Atlas />} />
            <Route path="*" element={<Navigate to="/atlas" replace />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
