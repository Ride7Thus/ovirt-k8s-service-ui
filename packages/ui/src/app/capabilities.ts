import { useQuery } from '@tanstack/react-query';
import type { Capabilities } from '@k8s-ui/shared';

export function useCapabilities() {
  return useQuery({
    queryKey: ['capabilities'],
    queryFn: async (): Promise<Capabilities> => {
      const r = await fetch('./api/capabilities');
      if (!r.ok) throw new Error(`capabilities: HTTP ${r.status}`);
      return r.json();
    },
    staleTime: 60_000,
  });
}
