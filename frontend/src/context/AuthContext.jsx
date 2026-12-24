import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, getToken, setToken } from '../services/api';

const AuthContext = createContext(null);

export const ROLE_HOME = {
  admin: '/admin',
  issuer: '/issuer',
  verifier: '/verifier',
  student: '/student/receipts',
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [systemStatus, setSystemStatus] = useState(null);

  const refreshSystemStatus = useCallback(async () => {
    if (!getToken()) return;
    try {
      const res = await apiRequest('/api/admin/system-status');
      setSystemStatus(res.data);
    } catch {
      // ignore
    }
  }, []);

  const loadSession = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const res = await apiRequest('/api/auth/me');
      setUser(res.data.user);
      await refreshSystemStatus();
    } catch {
      setToken('');
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [refreshSystemStatus]);

  useEffect(() => {
    loadSession();
  }, [loadSession]);

  const login = async (email, password) => {
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    });
    setToken(res.data.token);
    setUser(res.data.user);
    await refreshSystemStatus();
    return res.data.user;
  };

  const requestPasswordlessOtp = async (email) => {
    return apiRequest('/api/auth/passwordless/request', {
      method: 'POST',
      body: { email },
      auth: false,
    });
  };

  const verifyPasswordlessOtp = async ({ email, code, magicToken }) => {
    const res = await apiRequest('/api/auth/passwordless/verify', {
      method: 'POST',
      body: { email, code, magicToken },
      auth: false,
    });
    setToken(res.data.token);
    setUser(res.data.user);
    await refreshSystemStatus();
    return res.data.user;
  };

  const registerStudent = async (payload) => {
    const res = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: payload,
      auth: false,
    });
    setToken(res.data.token);
    setUser(res.data.user);
    await refreshSystemStatus();
    return res.data.user;
  };

  const logout = async () => {
    try {
      if (getToken()) await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setToken('');
    setUser(null);
    setSystemStatus(null);
  };

  const hasPermission = (perm) => Boolean(user?.permissions?.includes(perm));

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        systemStatus,
        refreshSystemStatus,
        login,
        requestPasswordlessOtp,
        verifyPasswordlessOtp,
        registerStudent,
        logout,
        hasPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
