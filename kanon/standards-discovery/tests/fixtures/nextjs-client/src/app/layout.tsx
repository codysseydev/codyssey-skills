export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script defer data-domain="acme.test" src="https://plausible.io/js/script.js" />
      </head>
      <body>{children}</body>
    </html>
  );
}
