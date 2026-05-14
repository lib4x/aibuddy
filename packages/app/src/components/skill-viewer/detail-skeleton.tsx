import { Skeleton } from "@/components/ui/skeleton";

export function DetailSkeleton() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-11 items-center px-4">
        <Skeleton className="h-5 w-32" />
      </div>
      <div className="flex flex-1">
        <div className="w-56 space-y-1.5 p-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-6 w-full" />
          ))}
        </div>
        <div className="flex-1 p-6">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="mt-2 h-4 w-5/6" />
          <Skeleton className="mt-2 h-4 w-4/6" />
        </div>
      </div>
    </div>
  );
}
