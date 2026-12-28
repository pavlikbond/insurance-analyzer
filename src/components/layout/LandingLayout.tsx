import { Outlet } from "react-router-dom";
import { Header } from "./Header";

export function LandingLayout() {
  return (
    <div className="min-h-screen">
      <Header />
      <Outlet />
    </div>
  );
}
