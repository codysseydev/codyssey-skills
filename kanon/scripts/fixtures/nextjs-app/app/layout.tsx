export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <script async src="https://challenges.cloudflare.com/turnstile/v0/api.js" />
      </head>
      <body>{children}</body>
    </html>
  );
}
