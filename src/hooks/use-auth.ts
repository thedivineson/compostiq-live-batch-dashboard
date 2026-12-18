import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useState } from "react";

import { supabase } from "@/integrations/supabase/client";
import { fetchUserRoles, highestRole, type AppRole } from "@/lib/batches";

/** Session + the signed-in user's role. Roles live in the database, never in the browser. */
export function useAuth() {
  const [session, setSession] = useState<Session | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [rolesLoading, setRolesLoading] = useState(false);
  const [roleError, setRoleError] = useState("");

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    void supabase.auth.getSession().then(({ data: current }) => {
      setSession(current.session);
      setSessionLoading(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (!userId) {
      setRoles([]);
      setRoleError("");
      return;
    }
    let cancelled = false;
    setRolesLoading(true);
    fetchUserRoles()
      .then((next) => {
        if (!cancelled) {
          setRoles(next);
          setRoleError("");
        }
      })
      .catch((error: Error) => {
        if (!cancelled) setRoleError(error.message);
      })
      .finally(() => {
        if (!cancelled) setRolesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  return {
    session,
    loading: sessionLoading || (Boolean(userId) && rolesLoading),
    role: highestRole(roles),
    email: session?.user.email ?? "",
    roleError,
    signOut,
  };
}
