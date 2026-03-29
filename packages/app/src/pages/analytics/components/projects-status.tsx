import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarGroup, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

import { projectsData, type Project } from "../data";
import { ActionMenu } from "./action-menu";

export function ProjectsStatus() {
  const { t } = useTranslation("analytics");

  return (
    <div className="col-span-12 lg:col-span-8">
      <Card>
        <CardHeader>
          <div className="flex min-w-0 items-center justify-between">
            <CardTitle className="text-base">{t("projects.projectsStatus")}</CardTitle>
            <ActionMenu />
          </div>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {projectsData.map((project) => (
              <ProjectCard key={project.uid} project={project} />
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function ProjectCard({ project }: { project: Project }) {
  const progressParts = project.progress.toFixed(2).split(".");

  return (
    <div className={cn("flex flex-col gap-4 border-l-4 border-transparent px-4", project.color)}>
      <div>
        <p className="text-foreground text-sm font-medium">{project.name}</p>
        <p className="text-muted-foreground mt-0.5 text-xs">{project.description}</p>
        <Badge variant="outline" className="mt-2 text-[10px]">
          {project.category}
        </Badge>
      </div>
      <div>
        <p>
          <span className="text-foreground text-xl font-semibold">%{progressParts[0]}.</span>
          <span className="text-muted-foreground text-xs">{progressParts[1]}</span>
        </p>
        <p className="text-muted-foreground mt-0.5 text-xs">{project.createdAt}</p>
      </div>
      <div className="flex items-center justify-between gap-2">
        <AvatarGroup>
          {project.teamMembers.map((member) => (
            <Avatar key={member.uid} size="sm">
              {member.avatar ? <AvatarImage src={member.avatar} alt={member.name} /> : null}
              <AvatarFallback className="text-[10px]">{member.name.charAt(0)}</AvatarFallback>
            </Avatar>
          ))}
        </AvatarGroup>
        <Button variant="ghost" size="icon-xs" className="rounded-full">
          <Icon icon="mdi:cog-outline" className="size-4" />
        </Button>
      </div>
    </div>
  );
}
