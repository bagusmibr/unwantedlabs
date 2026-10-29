import type { Metadata } from "next";
import BoostingClient from "./boosting-client";

export const metadata: Metadata = {
  title: "Boosting Valorant & CS2 — UNWANTED LABS",
  description:
    "Jasa boosting Valorant: rank boost, placement matches, dan single game wins untuk region NA, ASIA/OCE, dan EU. Hitung harga langsung dan order via WhatsApp atau Discord. Counter-Strike 2 segera hadir.",
  alternates: { canonical: "/boosting" },
};

export default function BoostingPage() {
  return <BoostingClient />;
}
