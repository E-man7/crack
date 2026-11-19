// HTML shell for every web page (web only; static rendering, runs in Node).
// https://docs.expo.dev/router/reference/static-rendering/#root-html
import { ScrollViewStyleReset } from 'expo-router/html';
import type { PropsWithChildren } from 'react';

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        {/* viewport-fit=cover lets safe-area insets work on notched phones. */}
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no, viewport-fit=cover" />
        <title>L-Track</title>
        <meta name="description" content="L-Track school portal for teachers, parents, students and transport." />
        <meta name="theme-color" content="#037f8c" />
        <meta name="color-scheme" content="light dark" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-title" content="L-Track" />

        {/* Makes the root view fill the page and scroll like a native app. */}
        <ScrollViewStyleReset />
        <style dangerouslySetInnerHTML={{ __html: baseStyles }} />
      </head>
      <body>{children}</body>
    </html>
  );
}

// Page background matches the app's screens so there is no white flash in
// dark mode while the bundle loads.
const baseStyles = `
body { background-color: #F8F9FA; -webkit-tap-highlight-color: transparent; }
@media (prefers-color-scheme: dark) { body { background-color: #181A20; } }
input, textarea, select, button { font-family: inherit; }
`;
