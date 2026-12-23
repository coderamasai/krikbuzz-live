import { API_ROUTES, healthResponseSchema, type HealthResponse } from '@krikbuzz/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';

async function fetchHealth(signal: AbortSignal): Promise<HealthResponse> {
  const response = await apiClient.get<unknown>(API_ROUTES.health, { signal });
  // Parsed, not cast: a proxy that answers 200 with an HTML page is not a healthy API.
  return healthResponseSchema.parse(response.data);
}

export function useApiHealth() {
  return useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    refetchInterval: 30_000,
    retry: 1,
  });
}
