import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@radix-ui/react-tooltip";

import Home from "./features/map/Home";
import ShopAsk from "./features/page/ShopPage";
import Visits from "./features/chat/Visits";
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
// The design's kit and its app layer last, so a screen built from them is
// drawn the way the canvas draws it.
import "./styles/kit.css";
import "./styles/app.css";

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
            {/* The map stays up under Your bookings and under a shop's page. */}
            <Route element={<Home />}>
              <Route index element={null} />
              <Route path="bookings" element={<Visits />} />
              <Route path=":slug" element={null} />
              <Route path=":slug/book" element={null} />
            </Route>
            <Route path="atlas" element={<Navigate to="/" replace />} />
            <Route path="console" element={<Console />} />
            <Route path="onboard" element={<Onboard />} />
            <Route path="operator" element={<Operator />} />
            <Route path="privacy" element={<Privacy />} />
            <Route path="your-page" element={<YourPage />} />
            {/* A business's own link: example.com/sanjeevani, with its booking
                sheet and its chat at /book and /ask. */}
            <Route path=":slug/ask" element={<ShopAsk />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
