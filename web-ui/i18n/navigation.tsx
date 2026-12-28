// 公開頁的連結與換頁：網址自動加上語系
import { useLocale } from "use-intl";
import type { ComponentProps } from "react";
import { routing } from "@/i18n/routing";
import { redirect as baseRedirect } from "@/runtime/interrupt";
import { Link as BaseLink, navigate, useRouter as useBaseRouter, usePathname as useFullPathname } from "@/runtime/router";

type Href = string | { pathname: string; query?: Record<string, string | number> };

function localize(href: Href, locale: string): string {
    const path = typeof href === "string"
        ? href
        : href.pathname + (href.query && Object.keys(href.query).length
            ? `?${new URLSearchParams(Object.entries(href.query).map(([k, v]) => [k, String(v)]))}` : "");
    if (!path.startsWith("/")) return path; // 外部網址、#錨點
    return `/${locale}${path === "/" ? "" : path}`;
}

export function Link({ href, locale, ...rest }: Omit<ComponentProps<typeof BaseLink>, "href"> & { href: Href; locale?: string }) {
    const current = useLocale();
    return <BaseLink href={localize(href, locale ?? current)} {...rest} />;
}

export function redirect({ href, locale }: { href: Href; locale: string }): never {
    return baseRedirect(localize(href, locale));
}

export function usePathname(): string {
    const path = useFullPathname();
    const locale = routing.locales.find((l) => path === `/${l}` || path.startsWith(`/${l}/`));
    return locale ? path.slice(locale.length + 1) || "/" : path;
}

export function useRouter() {
    const locale = useLocale();
    const base = useBaseRouter();
    const go = (replace: boolean) => (href: Href, opts?: { locale?: string }) => {
        // 記住選的語系：下次開沒帶語系的網址（例如首頁）時直接用
        if (opts?.locale) document.cookie = `NEXT_LOCALE=${opts.locale}; path=/; samesite=lax; max-age=31536000`;
        navigate(localize(href, opts?.locale ?? locale), replace);
    };
    return { ...base, push: go(false), replace: go(true) };
}
