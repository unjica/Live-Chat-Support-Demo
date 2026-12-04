"use client";
import { useEffect } from "react";
import AdminPage from "../admin/page";
import { useChatStore } from "@/store/chatStore";

export default function HistoryProbe() {
  useEffect(() => {
    Object.assign(window, { historyProbe: useChatStore });
  }, []);
  return <AdminPage />;
}
