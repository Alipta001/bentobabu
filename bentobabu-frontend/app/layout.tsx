import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Providers } from "@/providers/Providers";
import { AnalyticsProvider } from "@/components/analytics/AnalyticsProvider";
import { brandConfig } from "@/config/brand";
import { SITE_URL } from "@/lib/seo";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${brandConfig.name} | ${brandConfig.tagline}`,
    template: `%s | ${brandConfig.name}`,
  },
  description: brandConfig.description,
  keywords: [
    "healthy food",
    "protein meals",
    "fitness food India",
    "fresh fruit bowls",
    "balanced diet",
    "school nutritious meals",
    "senior citizen soft meals",
    "office healthy lunch",
  ],
  icons: {
    icon: [
      { url: "/apple-icon.png", type: "image/png", sizes: "180x180" },
    ],
    shortcut: "/apple-icon.png",
    apple: [
      { url: "/apple-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  authors: [{ name: brandConfig.name }],
  openGraph: {
    title: `${brandConfig.name} | ${brandConfig.tagline}`,
    description: brandConfig.description,
    type: "website",
    locale: "en_IN",
    siteName: brandConfig.name,
    images: [
      {
        url: brandConfig.logo.imagePath,
        width: 1040,
        height: 1024,
        alt: brandConfig.name,
      },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: "#354B35",
  width: "device-width",
  initialScale: 1,
};

const structuredData = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "WebSite",
      name: "BentoBabu",
      url: `${SITE_URL}/`,
    },
    {
      "@type": "Organization",
      name: "BentoBabu",
      url: `${SITE_URL}/`,
      logo: `${SITE_URL}${brandConfig.logo.imagePath}`,
    },
    {
      "@type": "LocalBusiness",
      name: "BentoBabu",
      url: `${SITE_URL}/`,
      openingHoursSpecification: [
        {
          "@type": "OpeningHoursSpecification",
          dayOfWeek: [
            "Monday",
            "Tuesday",
            "Wednesday",
            "Thursday",
            "Friday",
            "Saturday",
            "Sunday",
          ],
          opens: "10:00",
          closes: "22:00",
        },
      ],
    },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full scroll-smooth">
      <body className="min-h-full flex flex-col font-sans bg-[#F7F3EA] text-[#222922] antialiased selection:bg-[#354B35] selection:text-white">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
        />
        <Providers>
          {children}
          <AnalyticsProvider />
        </Providers>
      </body>
    </html>
  );
}
