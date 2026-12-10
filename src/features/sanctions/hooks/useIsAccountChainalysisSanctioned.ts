import { useEthereumAccount } from '@hyperlane-xyz/widgets';
import { useQuery } from '@tanstack/react-query';
import { isAddress } from 'viem';
import { useReadContract } from 'wagmi';
import { useMultiProvider } from '../../chains/hooks';

// Legacy Chainalysis sanctions oracle (stopped updating March 2026).
// Set NEXT_PUBLIC_SANCTIONS_API_URL to an https:// screening API base URL
// (e.g. https://eaglevirtual.com, keyless CORS GET) for post-March 2026 updates.
const ORACLE_ABI = [
  {
    inputs: [
      {
        internalType: 'address',
        name: 'addr',
        type: 'address',
      },
    ],
    name: 'isSanctioned',
    outputs: [
      {
        internalType: 'bool',
        name: '',
        type: 'bool',
      },
    ],
    stateMutability: 'view',
    type: 'function',
  },
] as const;
const ORACLE_ADDRESS = '0x40C57923924B5c5c5455c48D93317139ADDaC8fb';

function parseHttpsBaseUrl(rawUrl: string): { origin: string; basePath: string } | undefined {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return undefined;
    }
    return { origin: parsed.origin, basePath: parsed.pathname.replace(/\/+$/, '') };
  } catch {
    return undefined;
  }
}

async function fetchIsSanctionedViaApi(
  apiBase: { origin: string; basePath: string },
  address: string,
): Promise<boolean> {
  const endpoint = new URL(apiBase.origin);
  endpoint.pathname = `${apiBase.basePath}/v1/check/${encodeURIComponent(address)}`;
  endpoint.searchParams.set('only', 'sanctions');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(endpoint.toString(), {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Sanctions API returned HTTP ${res.status}`);
    }
    const data = (await res.json()) as {
      sanctions?: { complete?: unknown; status?: unknown };
    };
    if (data?.sanctions?.complete !== true) {
      throw new Error('Sanctions API response was incomplete');
    }
    if (data.sanctions.status === 'SANCTIONED') return true;
    if (data.sanctions.status === 'NONE' || data.sanctions.status === 'UNSANCTIONED') {
      return false;
    }
    throw new Error('Sanctions API returned an unrecognized status');
  } finally {
    clearTimeout(timer);
  }
}

export function useIsAccountChainalysisSanctioned() {
  const multiProvider = useMultiProvider();
  const evmAddress = useEthereumAccount(multiProvider).addresses[0]?.address;
  const rawApiUrl = process.env.NEXT_PUBLIC_SANCTIONS_API_URL;
  const apiBase = rawApiUrl ? parseHttpsBaseUrl(rawApiUrl) : undefined;

  const sanctioned = useReadContract({
    abi: ORACLE_ABI,
    functionName: 'isSanctioned',
    args: [isAddress(evmAddress) ? evmAddress : '0x'],
    chainId: 1,
    address: ORACLE_ADDRESS,
    query: { enabled: !!evmAddress && !apiBase },
  });

  const apiSanctioned = useQuery<boolean>({
    queryKey: ['useIsAccountSanctionsApi', apiBase?.origin, apiBase?.basePath, evmAddress],
    queryFn: () => fetchIsSanctionedViaApi(apiBase!, evmAddress!),
    enabled: !!evmAddress && !!apiBase,
    staleTime: 60_000,
  });

  return apiBase ? !!apiSanctioned.data : !!sanctioned.data;
}
