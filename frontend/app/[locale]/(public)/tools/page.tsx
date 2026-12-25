import type { Metadata } from '@/types';
import NavHubPage, { navHubMetadata } from '@/components/nav-hub-page';
import { TOOLS } from '@/libs/site-nav';

const HUB = { namespace: 'ToolsHub', path: '/tools', items: TOOLS } as const;

interface Props {
    params: Promise<{ locale: string }>
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
    return navHubMetadata(HUB, (await params).locale);
}

export default function ToolsHub() {
    return <NavHubPage {...HUB} />;
}
