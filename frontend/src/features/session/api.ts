import {
  API_ROUTES,
  authResponseSchema,
  userSchema,
  type AuthResponse,
  type LoginRequest,
  type PublicUser,
  type SignupRequest,
} from '@krikbuzz/shared';
import { apiClient } from '../../api/client';

export async function signUp(request: SignupRequest): Promise<AuthResponse> {
  const response = await apiClient.post<unknown>(API_ROUTES.signup, request);
  return authResponseSchema.parse(response.data);
}

export async function logIn(request: LoginRequest): Promise<AuthResponse> {
  const response = await apiClient.post<unknown>(API_ROUTES.login, request);
  return authResponseSchema.parse(response.data);
}

export async function fetchCurrentUser(token: string, signal: AbortSignal): Promise<PublicUser> {
  const response = await apiClient.get<unknown>(API_ROUTES.currentUser, {
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });
  return userSchema.parse(response.data);
}
