/** dnd-kit sortable-id helpers shared by kanban-board and kanban-column. */

const SORTABLE_PREFIX = "card-";

export const sortableIdFor = (cardId: string) => `${SORTABLE_PREFIX}${cardId}`;
export const cardIdFromSortable = (id: string) => id.replace(SORTABLE_PREFIX, "");
