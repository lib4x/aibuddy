import { ArrowRight, Code, Command, SquarePen, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { motion } from "motion/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

export interface TaskGuidanceProps {
  onSelect: (text: string) => void;
}

const SUGGESTED_ACTIONS: Array<{ icon: LucideIcon; titleKey: string; labelKey: string; promptKey: string }> = [
  { icon: Zap, titleKey: "guidance.explain", labelKey: "guidance.explainLabel", promptKey: "guidance.explainPrompt" },
  { icon: Code, titleKey: "guidance.code", labelKey: "guidance.codeLabel", promptKey: "guidance.codePrompt" },
  { icon: SquarePen, titleKey: "guidance.draft", labelKey: "guidance.draftLabel", promptKey: "guidance.draftPrompt" },
  {
    icon: Command,
    titleKey: "guidance.brainstorm",
    labelKey: "guidance.brainstormLabel",
    promptKey: "guidance.brainstormPrompt",
  },
];

const containerVariants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.1 },
  },
};

const itemVariants = {
  hidden: { opacity: 0, y: 20 },
  visible: { opacity: 1, y: 0 },
};

export function TaskGuidance({ onSelect }: TaskGuidanceProps) {
  const { t } = useTranslation("task");

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto p-4">
      <motion.div
        className="flex max-w-4xl flex-col items-center gap-8 text-center"
        initial="hidden"
        animate="visible"
        variants={containerVariants}
      >
        <motion.div className="space-y-4" variants={itemVariants}>
          <h2 className="text-4xl font-bold tracking-tight sm:text-5xl">
            <span className="from-foreground to-foreground/60 bg-gradient-to-r bg-clip-text text-transparent">
              {t("welcome")}
            </span>
          </h2>
          <p className="text-muted-foreground/80 mx-auto max-w-lg text-xl leading-relaxed">{t("welcomeDescription")}</p>
        </motion.div>

        <motion.div className="grid w-full grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4" variants={itemVariants}>
          {SUGGESTED_ACTIONS.map((action, index) => (
            <motion.button
              key={index}
              onClick={() => onSelect(t(action.promptKey))}
              className={cn(
                "group border-primary/10 bg-background/50 relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-xl border p-4 text-left transition-all",
                "hover:border-primary/30 hover:bg-primary/5 hover:shadow-md",
                "focus-visible:ring-ring h-full focus-visible:ring-2 focus-visible:outline-none",
                index % 2 === 1 ? "md:mt-4" : "",
              )}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.98 }}
            >
              <div className="absolute top-3 right-3 opacity-0 transition-opacity duration-300 group-hover:opacity-100">
                <ArrowRight className="text-primary/70 size-4" />
              </div>
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-3">
                  <div className="text-primary group-hover:text-primary transition-colors">
                    <action.icon className="size-5" />
                  </div>
                  <span className="text-muted-foreground/80 font-mono text-xs font-medium tracking-wider uppercase">
                    {t(action.titleKey)}
                  </span>
                </div>
                <div className="space-y-1">
                  <h3 className="text-foreground leading-tight font-semibold">{t(action.labelKey)}</h3>
                  <p className="text-muted-foreground/60 line-clamp-2 text-xs leading-relaxed">{t(action.promptKey)}</p>
                </div>
              </div>
            </motion.button>
          ))}
        </motion.div>
      </motion.div>
    </div>
  );
}
