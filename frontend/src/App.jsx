import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth, ROLE_HOME } from './context/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';

import LoginPage from './pages/LoginPage';
import VerifyPublicPage from './pages/VerifyPublicPage';
import ProfilePage from './pages/ProfilePage';

import AdminDashboard from './pages/AdminDashboard';
import AdminUsersPage from './pages/AdminUsersPage';
import AdminPermissionsPage from './pages/AdminPermissionsPage';
import AdminAuditLogsPage from './pages/AdminAuditLogsPage';

import IssuerDashboard from './pages/IssuerDashboard';
import IssuerSchemasPage from './pages/IssuerSchemasPage';
import IssuerIssuePage from './pages/IssuerIssuePage';
import IssuerBulkPage from './pages/IssuerBulkPage';
import IssuerTemplatesPage from './pages/IssuerTemplatesPage';

import VerifierDashboard from './pages/VerifierDashboard';
import VerifierProofPage from './pages/VerifierProofPage';
import VerifierFailedPage from './pages/VerifierFailedPage';

import StudentDashboard from './pages/StudentDashboard';
import StudentPayPage from './pages/StudentPayPage';
import StudentReceiptsPage from './pages/StudentReceiptsPage';

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={ROLE_HOME[user.role] || '/login'} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/verify" element={<VerifyPublicPage />} />

      {/* Admin */}
      <Route path="/admin" element={<ProtectedRoute allowedRoles={['admin']}><AdminDashboard /></ProtectedRoute>} />
      <Route path="/admin/users" element={<ProtectedRoute allowedRoles={['admin']}><AdminUsersPage /></ProtectedRoute>} />
      <Route path="/admin/permissions" element={<ProtectedRoute allowedRoles={['admin']}><AdminPermissionsPage /></ProtectedRoute>} />
      <Route path="/admin/audit-logs" element={<ProtectedRoute allowedRoles={['admin']}><AdminAuditLogsPage /></ProtectedRoute>} />

      {/* Issuer (+ Admin access) */}
      <Route path="/issuer" element={<ProtectedRoute allowedRoles={['issuer', 'admin']}><IssuerDashboard /></ProtectedRoute>} />
      <Route path="/issuer/schemas" element={<ProtectedRoute allowedRoles={['issuer', 'admin']}><IssuerSchemasPage /></ProtectedRoute>} />
      <Route path="/issuer/issue" element={<ProtectedRoute allowedRoles={['issuer', 'admin']}><IssuerIssuePage /></ProtectedRoute>} />
      <Route path="/issuer/bulk" element={<ProtectedRoute allowedRoles={['issuer', 'admin']}><IssuerBulkPage /></ProtectedRoute>} />
      <Route path="/issuer/templates" element={<ProtectedRoute allowedRoles={['issuer', 'admin']}><IssuerTemplatesPage /></ProtectedRoute>} />

      {/* Verifier (+ Admin/Issuer access for failed logs) */}
      <Route path="/verifier" element={<ProtectedRoute allowedRoles={['verifier', 'admin']}><VerifierDashboard /></ProtectedRoute>} />
      <Route path="/verifier/proof" element={<ProtectedRoute allowedRoles={['verifier', 'admin']}><VerifierProofPage /></ProtectedRoute>} />
      <Route path="/verifier/failed" element={<ProtectedRoute allowedRoles={['verifier', 'issuer', 'admin']}><VerifierFailedPage /></ProtectedRoute>} />

      {/* Student */}
      <Route path="/student" element={<ProtectedRoute allowedRoles={['student']}><StudentDashboard /></ProtectedRoute>} />
      <Route path="/student/pay" element={<ProtectedRoute allowedRoles={['student']}><StudentPayPage /></ProtectedRoute>} />
      <Route path="/student/receipts" element={<ProtectedRoute allowedRoles={['student']}><StudentReceiptsPage /></ProtectedRoute>} />

      {/* Shared Profile */}
      <Route path="/profile" element={<ProtectedRoute allowedRoles={['admin', 'issuer', 'verifier', 'student']}><ProfilePage /></ProtectedRoute>} />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
