import { useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";

/**
 * Cmd+K / Ctrl+K and the floating launcher open the investment agent
 * workspace. Replaces the older Cmd+K chat modal so users see one agent.
 */
export function AgentShortcut() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  useEffect(() => {
    if (!session?.access_token) return;
    const open = () => {
      if (pathname === "/app/agents") {
        document.getElementById("agent-question")?.focus();
        return;
      }
      navigate("/app/agents");
    };
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        open();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("aiwholesail:open-cmdk", open);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("aiwholesail:open-cmdk", open);
    };
  }, [session?.access_token, navigate, pathname]);

  return null;
}
