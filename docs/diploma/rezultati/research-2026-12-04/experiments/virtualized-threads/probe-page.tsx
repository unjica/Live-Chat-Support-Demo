"use client";
import { useEffect, useState } from "react";
import AdminPage from "../admin/page";
import { ChatWindow } from "@/components/visitor/ChatWindow";
import { useChatStore } from "@/store/chatStore";

export default function HistoryProbe() {
  const [visitor, setVisitor] = useState(false);
  useEffect(() => {
    setVisitor(new URLSearchParams(location.search).get("role") === "visitor");
    Object.assign(window, { historyProbe: useChatStore });
  }, []);
  return visitor ? <ChatWindow conversationId="bench" onClose={() => {}} /> : <AdminPage />;
}
