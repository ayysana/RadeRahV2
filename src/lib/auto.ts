/**
 * «دوره‌های تخصصی خودرو» — the automotive topics of the home page and /auto.
 * They live in the database (GET /auto-topics, managed in the admin panel); the constant list in
 * courses.ts is only the offline fallback for when the API cannot be reached.
 * A topic opens a course only while a live course is linked to it — otherwise «به‌زودی».
 */
import { useMemo } from "react";
import type { AutoTopicDto } from "@raderah/shared";
import { AUTO_TOPICS } from "./courses";
import { useStore } from "./store";

export type AutoTopicView = AutoTopicDto;

export function useAutoTopics(): AutoTopicView[] {
  const { state } = useStore();
  return useMemo<AutoTopicView[]>(
    () =>
      state.autoTopicsOnline
        ? state.autoTopics
        : // API unreachable: the bundled reference list keeps the section from being blank
          AUTO_TOPICS.map((t) => ({
            id: t.id,
            title: t.title,
            desc: t.desc,
            sortOrder: 0,
            isActive: true,
            courseId: null,
            course: null,
            updatedAt: "",
          })),
    [state.autoTopics, state.autoTopicsOnline],
  );
}
