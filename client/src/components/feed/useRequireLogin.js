import { useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";

// Returns check(): true for logged-in users; sends guests to the login page (and back here after)
export default function useRequireLogin() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  return useCallback(() => {
    if (user) return true;
    navigate("/login", { state: { from: location } });
    return false;
  }, [user, navigate, location]);
}
