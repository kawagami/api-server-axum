import type { Metadata } from '@/types';
import NavHubPage, { navHubMetadata } from '@/components/nav-hub-page';
import { GAMES } from '@/libs/site-nav';

const HUB = { namespace: 'GamesHub', path: '/games', items: GAMES } as const;

interface Props {
    params: Promise<{ locale: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    return navHubMetadata(HUB, (await params).locale);
}

export default function GamesHub() {
    return <NavHubPage {...HUB} />;
}
