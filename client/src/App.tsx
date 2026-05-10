import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth";
import { LoginPage } from "./pages/LoginPage";
import { WorkspacePage } from "./pages/WorkspacePage";

export default function App() {
  const auth = useAuth();

  if (auth.status === "loading") {
    return (
      <div className="panel">
        <p>読み込み中…</p>
      </div>
    );
  }

  return (
    <Routes>
      <Route
        path="/"
        element={
          auth.status === "authenticated" ? (
            <WorkspacePage />
          ) : (
            <Navigate to="/login" replace />
          )
        }
      />
      <Route
        path="/login"
        element={
          auth.status === "authenticated" ? <Navigate to="/" replace /> : <LoginPage />
        }
      />
    </Routes>
  );
}
