import { assetUrl } from "@/lib/utils";

export const statisticsData = [
  {
    label: "Income",
    value: "$67.6k",
    icon: "mdi:currency-usd",
    color: "text-blue-500",
    bg: "bg-blue-500/10",
  },
  {
    label: "Completed",
    value: "7.6k",
    icon: "mdi:check-circle-outline",
    color: "text-emerald-500",
    bg: "bg-emerald-500/10",
  },
  { label: "Pending", value: "143", icon: "mdi:clock-outline", color: "text-amber-500", bg: "bg-amber-500/10" },
  { label: "Dispatch", value: "618", icon: "mdi:truck-delivery-outline", color: "text-cyan-500", bg: "bg-cyan-500/10" },
  {
    label: "Products",
    value: "46k",
    icon: "mdi:package-variant-closed",
    color: "text-violet-500",
    bg: "bg-violet-500/10",
  },
  {
    label: "Customers",
    value: "8.8k",
    icon: "mdi:account-group-outline",
    color: "text-rose-500",
    bg: "bg-rose-500/10",
  },
];

export const salesDataMonthly = {
  series: [
    { name: "Sales", data: [45, 28, 50, 35, 55, 32, 60, 30, 45, 56, 50, 35, 45, 28, 50, 35] },
    { name: "Profit", data: [25, 14, 25, 20, 20, 12, 20, 15, 25, 14, 25, 20, 25, 14, 25, 20] },
  ],
  categories: [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29, 31],
};

export const salesDataYearly = {
  series: [
    { name: "Sales", data: [28, 45, 35, 50, 32, 55, 23, 60, 28, 45, 35, 50] },
    { name: "Profit", data: [14, 25, 20, 25, 12, 20, 15, 20, 14, 25, 20, 25] },
  ],
  categories: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

export const miniChartData = [
  { value: 654 },
  { value: 820 },
  { value: 102 },
  { value: 540 },
  { value: 154 },
  { value: 614 },
];

export const satisfactionData = [
  { label: "Excellent", count: 1029, percentage: 42, color: "bg-blue-500" },
  { label: "Very Good", count: 426, percentage: 18, color: "bg-emerald-500" },
  { label: "Good", count: 326, percentage: 14, color: "bg-cyan-500" },
  { label: "Poor", count: 395, percentage: 17, color: "bg-amber-500" },
  { label: "Very Poor", count: 129, percentage: 9, color: "bg-rose-500" },
];

export const bandwidthData = [
  { label: "HTTP Traffic", value: 393, unit: "Mb", percentage: 68, progressColor: "[&>div]:bg-emerald-500" },
  { label: "SMTP Traffic", value: 293, unit: "Mb", percentage: 55, progressColor: "[&>div]:bg-amber-500" },
  { label: "FTP Traffic", value: 36.6, unit: "Gb", percentage: 39, progressColor: "[&>div]:bg-violet-500" },
  { label: "POP3 Traffic", value: 96, unit: "Mb", percentage: 89, progressColor: "[&>div]:bg-slate-500" },
];

export const bandwidthChartData = [
  { value: 8107 },
  { value: 8128 },
  { value: 8122 },
  { value: 8165 },
  { value: 8340 },
  { value: 8423 },
  { value: 8423 },
  { value: 8514 },
  { value: 8481 },
  { value: 8487 },
  { value: 8506 },
  { value: 8626 },
  { value: 8668 },
  { value: 8602 },
  { value: 8607 },
  { value: 8512 },
  { value: 8496 },
  { value: 8600 },
  { value: 8881 },
  { value: 9340 },
];

interface TeamMember {
  uid: string;
  name: string;
  avatar?: string;
}

export interface Project {
  uid: number;
  name: string;
  description: string;
  category: string;
  progress: number;
  createdAt: string;
  color: string;
  teamMembers: TeamMember[];
}

export const projectsData: Project[] = [
  {
    uid: 1,
    name: "Web Design",
    description: "Design Learn Management System",
    color: "border-l-cyan-500",
    category: "UI/UX Design",
    progress: 55.23,
    createdAt: "June 08, 2021",
    teamMembers: [
      { uid: "5", name: "Katrina West", avatar: assetUrl("/images/avatar/avatar-11.jpg") },
      { uid: "6", name: "Henry Curtis", avatar: assetUrl("/images/avatar/avatar-4.jpg") },
      { uid: "7", name: "Raul Bradley", avatar: assetUrl("/images/avatar/avatar-5.jpg") },
    ],
  },
  {
    uid: 2,
    name: "Mobile App",
    description: "Ecommerce Application",
    color: "border-l-violet-500",
    category: "Ecommerce",
    progress: 14.84,
    createdAt: "May 01, 2021",
    teamMembers: [
      { uid: "8", name: "Samantha Shelton" },
      { uid: "9", name: "Corey Evans", avatar: assetUrl("/images/avatar/avatar-6.jpg") },
      { uid: "10", name: "Lance Tucker" },
    ],
  },
  {
    uid: 3,
    name: "Design System",
    description: "Create LMS design system on figma",
    color: "border-l-amber-500",
    category: "Figma",
    progress: 87.4,
    createdAt: "September 16, 2021",
    teamMembers: [
      { uid: "6", name: "Henry Curtis", avatar: assetUrl("/images/avatar/avatar-4.jpg") },
      { uid: "7", name: "Raul Bradley", avatar: assetUrl("/images/avatar/avatar-5.jpg") },
      { uid: "8", name: "Samantha Shelton" },
    ],
  },
];

interface Award {
  uid: string;
  label: string;
  image: string;
}

interface Relations {
  calls: number;
  chatMessages: number;
  emails: number;
}

export interface Seller {
  uid: string;
  name: string;
  avatar?: string;
  messages?: number | null;
  mails?: number | null;
  sells: number;
  target: number;
  clients: number;
  relations: Relations;
  awards: Award[];
}

export const sellersData: Seller[] = [
  {
    uid: "1",
    name: "Travis Fuller",
    avatar: assetUrl("/images/avatar/avatar-5.jpg"),
    messages: 2,
    mails: 4,
    sells: 2348,
    target: 3000,
    clients: 78,
    relations: { calls: 0.33, chatMessages: 0.17, emails: 0.5 },
    awards: [
      { uid: "1", label: "Award level 1", image: assetUrl("/images/awards/award-19.svg") },
      { uid: "2", label: "Award level 2", image: assetUrl("/images/awards/award-2.svg") },
      { uid: "3", label: "Award level 3", image: assetUrl("/images/awards/award-5.svg") },
    ],
  },
  {
    uid: "2",
    name: "Konnor Guzman",
    avatar: assetUrl("/images/avatar/avatar-18.jpg"),
    messages: null,
    mails: 2,
    sells: 1451,
    target: 2000,
    clients: 54,
    relations: { calls: 0.24, chatMessages: 0.56, emails: 0.2 },
    awards: [
      { uid: "1", label: "Award level 1", image: assetUrl("/images/awards/award-1.svg") },
      { uid: "2", label: "Award level 2", image: assetUrl("/images/awards/award-6.svg") },
      { uid: "3", label: "Award level 3", image: assetUrl("/images/awards/award-9.svg") },
    ],
  },
  {
    uid: "3",
    name: "Alfredo Elliott",
    avatar: assetUrl("/images/avatar/avatar-6.jpg"),
    messages: 4,
    mails: null,
    sells: 423,
    target: 500,
    clients: 16,
    relations: { calls: 0.6, chatMessages: 0.23, emails: 0.17 },
    awards: [
      { uid: "1", label: "Award level 1", image: assetUrl("/images/awards/award-14.svg") },
      { uid: "2", label: "Award level 2", image: assetUrl("/images/awards/award-13.svg") },
    ],
  },
  {
    uid: "4",
    name: "Samantha Shelton",
    avatar: assetUrl("/images/avatar/avatar-11.jpg"),
    messages: null,
    mails: 2,
    sells: 579,
    target: 800,
    clients: 24,
    relations: { calls: 0.4, chatMessages: 0.36, emails: 0.24 },
    awards: [
      { uid: "1", label: "Award level 1", image: assetUrl("/images/awards/award-15.svg") },
      { uid: "2", label: "Award level 2", image: assetUrl("/images/awards/award-13.svg") },
    ],
  },
  {
    uid: "5",
    name: "Derrick Simmons",
    avatar: assetUrl("/images/avatar/avatar-19.jpg"),
    messages: null,
    mails: null,
    sells: 6541,
    target: 8000,
    clients: 145,
    relations: { calls: 0.55, chatMessages: 0.3, emails: 0.15 },
    awards: [
      { uid: "1", label: "Award level 1", image: assetUrl("/images/awards/award-15.svg") },
      { uid: "2", label: "Award level 2", image: assetUrl("/images/awards/award-5.svg") },
      { uid: "3", label: "Award level 3", image: assetUrl("/images/awards/award-25.svg") },
    ],
  },
  {
    uid: "6",
    name: "Katrina West",
    avatar: assetUrl("/images/avatar/avatar-7.jpg"),
    messages: null,
    mails: 1,
    sells: 3481,
    target: 5000,
    clients: 96,
    relations: { calls: 0.09, chatMessages: 0.41, emails: 0.5 },
    awards: [
      { uid: "1", label: "Award level 1", image: assetUrl("/images/awards/award-1.svg") },
      { uid: "2", label: "Award level 2", image: assetUrl("/images/awards/award-24.svg") },
      { uid: "3", label: "Award level 3", image: assetUrl("/images/awards/award-30.svg") },
    ],
  },
];

interface ActivityEvent {
  title: string;
  description: string;
  time: string;
  color: "default" | "success" | "warning" | "destructive";
  icon: string;
  iconColor: string;
  tags?: string[];
}

export const activityEvents: ActivityEvent[] = [
  {
    title: "User Photo Changed",
    description: "John Doe changed his avatar photo",
    time: "12 minutes ago",
    color: "default" as const,
    icon: "mdi:account-circle-outline",
    iconColor: "text-primary",
  },
  {
    title: "Design Completed",
    description: "Robert Nolan completed the design of the CRM application",
    time: "3 hours ago",
    color: "success" as const,
    icon: "mdi:leaf",
    iconColor: "text-emerald-500",
    tags: ["UI/UX", "CRM", "Dashboard"],
  },
  {
    title: "ER Diagram",
    description: "Team completed the ER diagram app",
    time: "1 day ago",
    color: "warning" as const,
    icon: "mdi:chart-line",
    iconColor: "text-amber-500",
  },
  {
    title: "Weekly Report",
    description: "The weekly report was uploaded",
    time: "2 days ago",
    color: "destructive" as const,
    icon: "mdi:history",
    iconColor: "text-destructive",
  },
];
