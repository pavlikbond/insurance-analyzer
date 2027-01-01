import { createBrowserRouter, Navigate, RouterProvider, Routes, Route } from "react-router-dom";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/sonner";
import { queryClient } from "@/lib/queryClient";
import { AuthProvider } from "@/contexts/AuthContext";
import { AppLayout } from "@/components/layout/AppLayout";
import { LandingLayout } from "@/components/layout/LandingLayout";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { GuestRoute } from "@/components/GuestRoute";
import { ScrollManager } from "@/components/ScrollManager";
import { Home } from "@/pages/Home";
import { Invite } from "@/pages/Invite";
import { NotFound } from "@/pages/NotFound";
import { Privacy } from "@/pages/legal/Privacy";
import { Terms } from "@/pages/legal/Terms";
import { SignIn } from "@/pages/auth/SignIn";
import { SignUp } from "@/pages/auth/SignUp";
import { ForgotPassword } from "@/pages/auth/ForgotPassword";
import { ResetPassword } from "@/pages/auth/ResetPassword";
import { Dashboard } from "@/pages/Dashboard";
import { Cases } from "@/pages/Cases";
import { CaseDetail } from "@/pages/CaseDetail";
import { OldPolicyLink, OldReviewLink } from "@/pages/OldLinks";
import { Upload } from "@/pages/Upload";
import { AdminQueue } from "@/pages/admin/AdminQueue";
import { AdminReviewDetail } from "@/pages/admin/AdminReviewDetail";
import { AdminHistory } from "@/pages/admin/AdminHistory";
import { AdminPeople } from "@/pages/admin/AdminPeople";
import { AdminRoute } from "@/components/AdminRoute";
import { CustomerRoute } from "@/components/CustomerRoute";
import { Settings } from "@/pages/Settings";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";

function AppRoutes() {
  return (
    <>
      <ScrollManager />
      <Routes>
        {/* Public pages - same for signed-in and signed-out visitors */}
        <Route element={<LandingLayout />}>
          <Route path="/" element={<Home />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/invite/:token?" element={<Invite />} />
          <Route path="*" element={<NotFound />} />
        </Route>

        {/* Auth pages - redirect if already authenticated */}
        <Route
          element={
            <GuestRoute>
              <LandingLayout />
            </GuestRoute>
          }
        >
          <Route path="/signin" element={<SignIn />} />
          <Route path="/signup" element={<SignUp />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
        </Route>

        {/* Protected app routes */}
        <Route
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route element={<CustomerRoute />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/cases" element={<Cases />} />
            <Route path="/cases/:id" element={<CaseDetail />} />
            <Route path="/upload" element={<Upload />} />
            {/* Links from before cases existed, still in emails and open Stripe checkouts */}
            <Route path="/policies" element={<Navigate to="/cases" replace />} />
            <Route path="/policies/:id" element={<OldPolicyLink />} />
            <Route path="/reviews" element={<Navigate to="/cases" replace />} />
            <Route path="/reviews/:id" element={<OldReviewLink />} />
          </Route>
          <Route path="/admin" element={<Navigate to="/admin/reviews" replace />} />
          <Route
            path="/admin/reviews"
            element={
              <AdminRoute>
                <AdminQueue />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/reviews/:id"
            element={
              <AdminRoute>
                <AdminReviewDetail />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/history"
            element={
              <AdminRoute adminOnly>
                <AdminHistory />
              </AdminRoute>
            }
          />
          <Route
            path="/admin/people"
            element={
              <AdminRoute adminOnly>
                <AdminPeople />
              </AdminRoute>
            }
          />
          <Route path="/settings" element={<Settings />} />
        </Route>
      </Routes>
      <Toaster />
    </>
  );
}

// A data router (not <BrowserRouter>) so pages can block navigation when there are unsaved changes
const router = createBrowserRouter([{ path: "*", element: <AppRoutes /> }]);

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ReactQueryDevtools />
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
