import React, { useCallback, useEffect, useState } from 'react';
import { User } from '../types';
import { api, clearSession, getSessionToken, getStoredUser } from '../services/api';
import { AuthContext } from './useAuth';

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(() => {
    return getSessionToken() ? getStoredUser() : null;
  });

  const login = useCallback(async (email: string, pass: string) => {
    const res = await api.login(email, pass);
    setUser(res.user);
  }, []);

  const logout = useCallback(() => {
    setUser(null);
    clearSession();
  }, []);

  useEffect(() => {
    const handleUnauthorized = () => {
      logout();
    };
    window.addEventListener('auth:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', handleUnauthorized);
  }, [logout]);

  return (
    <AuthContext.Provider value={{ user, login, logout, isAuthenticated: !!user }}>
      {children}
    </AuthContext.Provider>
  );
};
