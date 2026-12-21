import { redirect } from 'next/navigation';
import { decodeRouteParam } from '@/lib/utils/route-param';

interface PageProps {
  params: Promise<{ name: string }>;
}

export default async function RedirectBroadcastWikiPokemonPage({ params }: PageProps) {
  const { name } = await params;
  redirect(`/pokemon/${encodeURIComponent(decodeRouteParam(name))}`);
}

export const permanent = true;
