import { Loader2 } from "lucide-react";

import { Card, CardContent } from "@aibuddy/app/components/ui/card";

export function PanelLoadingCard() {
  return (
    <Card>
      <CardContent className="flex justify-center py-12">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </CardContent>
    </Card>
  );
}
