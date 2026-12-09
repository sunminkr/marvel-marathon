import type { Metadata } from 'next';
import './watch.css';
import './social.css';
import './comments.css';

export const metadata: Metadata = {
  title: '마블 몰아보기 · 나만의 MCU 여정',
  description:
    '실제 포스터와 하나의 시간축으로 이어가는 MCU 정주행. 분·초 진도, 배속, 연결 작품과 예정작을 한곳에서.',
  icons: {
    icon: '/favicon.svg',
    shortcut: '/favicon.svg',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
