import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, getToken, setToken } from '../services/api';

const AuthContext = createContext(null);

export const ROLE_HOME = {
  admin: '/admin',
  issuer: '/issuer',
  verifier: '/verifier',
  student: '/student/pay',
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

  const getHumanCheck = async () => {
    return apiRequest('/api/auth/human-check', { auth: false });
  };

  const login = async (email, password, role, humanCheck = {}) => {
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email, password, role, requireOtp: true, ...humanCheck },
      auth: false,
    });
    if (res.data?.otpRequired) {
      return res.data;
    }
    setToken(res.data.token);
    setUser(res.data.user);
    await refreshSystemStatus();
    return { otpRequired: false, user: res.data.user };
  };

  const requestQrLogin = async (email, role, humanCheck = {}) => {
    return apiRequest('/api/auth/qr/request', {
      method: 'POST',
      body: { email, role, ...humanCheck },
      auth: false,
    });
  };

  const checkQrLoginStatus = async (token) => {
    const res = await apiRequest(`/api/auth/qr/status?token=${encodeURIComponent(token)}`, {
      auth: false,
    });
    if (res.data?.status === 'approved' && res.data?.token && res.data?.user) {
      setToken(res.data.token);
      setUser(res.data.user);
      await refreshSystemStatus();
    }
    return res;
  };

  const requestPasswordReset = async (email, role, humanCheck = {}) => {
    return apiRequest('/api/auth/forgot-password/request', {
      method: 'POST',
      body: { email, role, ...humanCheck },
      auth: false,
    });
  };

  const confirmPasswordReset = async ({ email, code, newPassword, role }) => {
    return apiRequest('/api/auth/forgot-password/reset', {
      method: 'POST',
      body: { email, code, newPassword, role },
      auth: false,
    });
  };

  const requestPasswordlessOtp = async (email, role) => {
    return apiRequest('/api/auth/passwordless/request', {
      method: 'POST',
      body: { email, ...(role ? { role } : {}) },
      auth: false,
    });
  };

  const verifyPasswordlessOtp = async ({ email, code, magicToken, role }) => {
    const res = await apiRequest('/api/auth/passwordless/verify', {
      method: 'POST',
      body: { email, code, magicToken, ...(role ? { role } : {}) },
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
        getHumanCheck,
        login,
        requestQrLogin,
        checkQrLoginStatus,
        requestPasswordReset,
        confirmPasswordReset,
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
