export interface DemoCourse {
  course_id: number;
  name: string;
  lesson_count: number;
  duration: number;
  category: string;
  students: number;
  level: string;
  price: number;
  rating: number;
  earning: number;
  status: string;
}

export const LEVEL_OPTIONS = [
  { value: "beginner", label: "Beginner", index: 1 },
  { value: "intermediate", label: "Intermediate", index: 2 },
  { value: "advanced", label: "Advanced", index: 3 },
  { value: "expert", label: "Expert", index: 4 },
];

export const STATUS_OPTIONS = [
  { value: "published", label: "Published" },
  { value: "draft", label: "Draft" },
  { value: "archived", label: "Archived" },
  { value: "pending", label: "Pending" },
];

export const STATUS_COLORS: Record<string, string> = {
  published: "bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300",
  draft: "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300",
  archived: "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300",
  pending: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300",
};

export const CATEGORY_OPTIONS = [
  { value: "development", label: "Development" },
  { value: "design", label: "Design" },
  { value: "marketing", label: "Marketing" },
  { value: "business", label: "Business" },
  { value: "photography", label: "Photography" },
];

function r(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

const names = [
  "React Fundamentals",
  "Advanced TypeScript",
  "UI/UX Design Mastery",
  "Node.js Backend",
  "Python for Data Science",
  "Digital Marketing 101",
  "Photography Basics",
  "Business Strategy",
  "Vue.js Complete Guide",
  "GraphQL in Practice",
  "Figma Masterclass",
  "SEO Optimization",
  "Mobile App Development",
  "Machine Learning Intro",
  "Cloud Architecture",
  "Docker & Kubernetes",
  "CSS Grid & Flexbox",
  "Product Management",
  "Copywriting Essentials",
  "Angular Deep Dive",
  "Rust Programming",
  "Video Editing Pro",
  "Email Marketing",
  "Financial Modeling",
  "Swift for iOS",
  "WordPress Development",
  "Social Media Strategy",
  "Data Visualization",
  "Next.js Full Stack",
  "Agile Methodology",
];

const categories = ["development", "design", "marketing", "business", "photography"];
const levels = ["beginner", "intermediate", "advanced", "expert"];
const statuses = ["published", "draft", "archived", "pending"];

export const demoCourses: DemoCourse[] = names.map((name, i) => ({
  course_id: i + 1,
  name,
  lesson_count: r(5, 60),
  duration: r(1800000, 72000000),
  category: categories[i % categories.length],
  students: r(50, 5000),
  level: levels[i % levels.length],
  price: r(9, 199),
  rating: +(Math.random() * 3 + 2).toFixed(1),
  earning: r(500, 50000),
  status: statuses[i % statuses.length],
}));
