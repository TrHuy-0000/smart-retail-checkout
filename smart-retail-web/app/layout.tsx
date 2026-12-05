import type { Metadata } from "next";
import { Be_Vietnam_Pro, Geist_Mono } from "next/font/google";
import "./globals.css";

// Be Vietnam Pro hỗ trợ đầy đủ dấu tiếng Việt (Geist thì không có subset vietnamese).
// Giữ tên biến --font-geist-sans để globals.css mặc định của Next vẫn dùng được.
const sans = Be_Vietnam_Pro({
  variable: "--font-geist-sans",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const mono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Smart Checkout – Quản lý thanh toán RFID",
  description:
    "Dashboard giám sát giỏ hàng realtime, đơn hàng và sản phẩm cho quầy thanh toán thông minh dùng ESP32 và RFID.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="vi"
      className={`${sans.variable} ${mono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}