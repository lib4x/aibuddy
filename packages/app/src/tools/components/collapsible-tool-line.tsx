"use client";

import type { ReactNode } from "react";
import { useState } from "react";

import type { AppToolPart } from "@aibuddy/common";

import { getToolStatus } from "@/lib/utils";
import { ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { useReleaseAutoScroll } from "@/components/message/auto-scroll-control";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

/**
 * 可点击展开的「旁白行」外壳 —— reasoning 式工具族的共享原语。
 *
 * 折叠态 = 一行 borderless 旁白(跟 reasoning / text 同一垂直节奏);点击 → 下方
 * 展开干净 body。最早给 search 家族(tavily / exa_*)用,现在是整个「过程旁白」
 * 语域工具的统一外壳:search、read_file、team_create … 都套同一层,保证折叠行的
 * 字号 / icon / 间距 / 颜色由 `ToolCompactRow`(borderless)构造保证一致。
 *
 * 复用而非另起:trigger 直接用 `ToolCompactRow`(borderless)—— 跟记忆 / 技能 /
 * browser 等 T1 旁白行**同一个原语**。「能点开」= 在 `ToolCompactRow` 外包一层
 * `Collapsible`:折叠态就是普通旁白行,点击展开下方 body。不能点的工具(记忆 /
 * 技能)就是裸 `ToolCompactRow`—— 两者唯一区别就是有没有这层 Collapsible。
 *
 * borderless 是 inline-flex(内容宽),ToolCompactRow 内的 `ml-auto` chevron 在内容宽
 * 容器里没有富余空间 → 自然紧随文字(符合 reasoning 的 hug-content 约定)。
 * loading / error 态由 ToolCompactRow 依据 `part.state` 统一处理(shimmer / XCircle)。
 */
interface CollapsibleToolLineProps {
  part: AppToolPart;
  /** family icon,size-3.5(对齐 ToolCompactRow 的 icon 规格) */
  icon: ReactNode;
  /** 主文本:loading 时传 string(ToolCompactRow 自动走 shimmer);完成时传 verb·target JSX */
  primary: ReactNode;
  /** 次文本(如结果数),ToolCompactRow 以 ` · ` muted 追加 */
  secondary?: ReactNode;
  /**
   * 可选:done 态下 action icon 的 Tailwind 颜色类(如 shell 非零退出码 → text-warning)。
   * 不传则跟其它工具一致(muted → hover foreground)—— 折叠行视觉默认统一,只有需要
   * 表达状态的工具才染色。
   */
  iconColor?: string;
  /** 可选:done 态下 secondary 值的颜色类(如 shell 非零退出码 → text-warning)。
   *  把状态信号落在 secondary 文字上,icon 保持中性身份色。 */
  secondaryColor?: string;
  /** 富结果 body:逐条结果项 / skeleton / 空态 / 错误态,由调用方按 state 渲染 */
  children: ReactNode;
  /**
   * 默认 true:body 套 ScrollAreaShadow(max-h-64)整体截断滚动 —— 适合 exa 的
   * 等高富卡片列表。
   * 传 false:body 不截断、不滚动,由调用方自管(如 tavily 让 AI answer 固定常显、
   * 仅「来源」列表自己截断到 ~5 条滚动,或 read_file 让代码区自己截断、底部 meta
   * 常显),避免外壳 + 内层双滚动条嵌套。
   */
  scrollBody?: boolean;
  /**
   * 展开 body 外层 wrapper 的 className,默认 `mt-1.5` —— 给折叠行与 body 之间留 6px。
   * 带框 body(read_file / write_file 的 OutputCell)需要这道间隔;无框纯列表
   * (team_create 的 roster)传 `""` 让它紧贴流下来,像 reasoning 正文一样连续。
   */
  bodyClassName?: string;
  /**
   * 可选:展开/收起回调。search / read_file 不用;team_create 用它在「首次展开」时
   * 触发历史 snapshot 的懒加载(折叠态不付 HTTP)。在内部 open 状态更新后调用。
   */
  onOpenChange?: (open: boolean) => void;
}

export function CollapsibleToolLine({
  part,
  icon,
  primary,
  secondary,
  iconColor,
  secondaryColor,
  children,
  scrollBody = true,
  bodyClassName = "mt-1.5",
  onOpenChange,
}: CollapsibleToolLineProps) {
  const [open, setOpen] = useState(false);
  const releaseAutoScroll = useReleaseAutoScroll();

  // 无 body（空态 / 0 结果工具）→ 渲染不可展开的纯旁白行:折叠行的 secondary(「0 处匹配」/
  // 「未命中」)本身就是完整结果,没有可钻入的内容。不套 .group/tool → ToolCompactRow 的
  // chevron 保持隐藏,于是「有无 chevron」顺带成了「里面有没有东西」的信号。展开一个 0 结果
  // 只会把同一句话在更臃肿的两行块里重说一遍,是纯冗余。
  if (!children) {
    return (
      <ToolCompactRow
        part={part}
        icon={icon}
        primary={primary}
        secondary={secondary}
        iconColor={iconColor}
        secondaryColor={secondaryColor}
        borderless
      />
    );
  }

  // 展开「已结束」的工具 = 读历史:先释放聊天的贴底锁,使这次展开撑高引发的 resize 不
  // 把主体拽到底部。但展开「仍在流式」的工具 = 想看它写 —— 保持锁,让撑高 resize 走库的
  // 吸底分支把卡片带进视野,后续 chunk 继续跟随(高度由 body 自身 max-h 封顶,不会逐
  // chunk 滚动)。折叠(收起)是 negative resize,库会自行重新贴底,无需处理。
  const handleOpenChange = (next: boolean) => {
    if (next && !getToolStatus(part).isPending) releaseAutoScroll();
    setOpen(next);
    onOpenChange?.(next);
  };

  // 间距只由父层 parts 容器的 gap-1.5(6px)提供——跟 text / reasoning / 其它 T1 旁白行
  // 同节奏(见 message-part.tsx「T1 borderless 旁白行不叠自己的 mb」)。不叠 my-*,
  // 否则搜索行会比相邻 reasoning 多撑一截,前后承接失衡。
  return (
    <Collapsible open={open} onOpenChange={handleOpenChange} className="not-prose">
      {/* group/tool:让 ToolCompactRow 的 chevron 显形(它靠 .group/tool 选择器);
          flex w-full:整行可点 + 内部 inline-flex 的 ToolCompactRow 靠左(button 默认
          text-align:center 会把 inline 级子元素居中,用 flex 容器规避)。 */}
      <CollapsibleTrigger className="group/tool flex w-full cursor-pointer text-left">
        <ToolCompactRow
          part={part}
          icon={icon}
          primary={primary}
          secondary={secondary}
          iconColor={iconColor}
          secondaryColor={secondaryColor}
          isExpanded={open}
          borderless
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="outline-none">
        {/* body 不缩进,跟 reasoning content 一样左对齐(结果项自带 px-2 内边距)。
            scrollBody=true:整体套 ScrollAreaShadow(max-h-64)截断。关键:max-h 挂在
            Viewport(viewportClassName)而非 Root —— Radix Viewport 的 h-full 在「只有
            max-h 的 Root」下解析不出高度、overflow 不触发(见 tool-view.tsx 注释)。
            scrollBody=false:不截断,调用方自管内层滚动,避免双滚动条嵌套。 */}
        {scrollBody ? (
          <ScrollAreaShadow
            className={bodyClassName}
            viewportClassName="max-h-64 overscroll-contain"
            scrollBarSize={6}
            followTail={getToolStatus(part).isPending}
          >
            <div className="pr-2.5">{children}</div>
          </ScrollAreaShadow>
        ) : (
          <div className={bodyClassName}>{children}</div>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}
