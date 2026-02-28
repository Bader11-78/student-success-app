import { redirect } from "next/navigation";

export default function DashboardRecommendationsRedirect() {
  redirect("/recommendations");
}