import globals from 'globals';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

// 專案慣例由 lint 守：只寫在 ARCHITECTURE.md 的話，漏用沒有任何執行期徵兆。
// 管不到的（Tailwind class、檔案層級的規則）在 scripts/check-conventions.sh，CI 兩者都跑。

const base = {
    files: ['**/*.{js,mjs,ts,tsx}'],
    plugins: { react, 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    languageOptions: { parser: tseslint.parser, globals: { ...globals.browser, ...globals.node } },
    settings: { react: { version: 'detect' } },
    rules: {
        ...react.configs.recommended.rules,
        ...reactHooks.configs.recommended.rules,
        'react/react-in-jsx-scope': 'off',
        'react/prop-types': 'off',
        'react/no-unknown-property': 'off',
        'react/jsx-no-target-blank': 'off',
        'jsx-a11y/alt-text': ['warn', { elements: ['img'], img: ['Image'] }],
        'jsx-a11y/aria-props': 'warn',
        'jsx-a11y/aria-proptypes': 'warn',
        'jsx-a11y/aria-unsupported-elements': 'warn',
        'jsx-a11y/role-has-required-aria-props': 'warn',
        'jsx-a11y/role-supports-aria-props': 'warn',
    },
};

/** 公開頁：導航一律走 locale-aware 的 `@/i18n/navigation`，否則換頁會掉 locale prefix */
const publicNavigation = {
    files: ['app/\\[locale\\]/**/*.{ts,tsx}', 'components/*.{ts,tsx}'],
    rules: {
        'no-restricted-imports': ['error', {
            paths: [{
                name: '@/runtime/router',
                importNames: ['Link', 'useRouter', 'usePathname', 'navigate'],
                message: '公開頁改用 `@/i18n/navigation` 的同名匯出（自動帶 locale）。外部連結用 <a>。',
            }, {
                name: '@/runtime/interrupt',
                importNames: ['redirect'],
                message: '公開頁改用 `@/i18n/navigation` 的 redirect（自動帶 locale）。',
            }],
        }],
    },
};

/** 全站 */
const global = {
    rules: {
        'no-restricted-syntax': ['error',
            {
                selector: "CallExpression[callee.name='alert'], CallExpression[callee.object.name='window'][callee.property.name='alert']",
                message: '改用 `components/toast.tsx` 的 useToast()（頁面層級錯誤用 ErrorBanner）。',
            },
            {
                selector: "CallExpression[callee.property.name=/^toLocale(Date|Time)?String$/][callee.object.type='NewExpression'][callee.object.callee.name='Date'][arguments.length=0]",
                message: '日期不帶 locale / timeZone 會隨執行環境變（打包時是 UTC、瀏覽器是訪客的時區）。後台用 `libs/admin-datetime.ts`，前台用 `Intl.DateTimeFormat(locale, { timeZone: "Asia/Taipei" })`。',
            },
        ],
    },
};

const config = [
    { ignores: ['node_modules/**', 'public/**', 'e2e/.artifacts/**', 'e2e/.deps/**'] },
    base,
    global,
    publicNavigation,
];

export default config;
