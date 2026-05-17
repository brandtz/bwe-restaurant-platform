import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  pgEnum,
  uniqueIndex,
  index,
  primaryKey,
} from 'drizzle-orm/pg-core'
import { relations, sql } from 'drizzle-orm'

// ---------- Enums ----------

export const orderTypeEnum = pgEnum('order_type', ['pickup', 'delivery'])
export const orderStatusEnum = pgEnum('order_status', [
  'pending',
  'confirmed',
  'preparing',
  'ready',
  'completed',
  'cancelled',
  'clover_sync_failed',
])
export const staffRoleEnum = pgEnum('staff_role', [
  'super_admin',
  'org_admin',
  'org_manager',
  'staff',
  'viewer',
])
export const actorTypeEnum = pgEnum('actor_type', ['customer', 'staff', 'system'])

// ---------- Tenants ----------

export const restaurants = pgTable(
  'restaurants',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    cloverMerchantId: text('clover_merchant_id'),
    // Encrypted at rest (AES-256-GCM via src/lib/crypto.ts)
    cloverApiTokenEncrypted: text('clover_api_token_encrypted'),
    stripeAccountId: text('stripe_account_id'),
    stripePlatformFeeBps: integer('stripe_platform_fee_bps').notNull().default(0), // basis points
    timezone: text('timezone').notNull().default('America/Los_Angeles'),
    config: jsonb('config').notNull().default(sql`'{}'::jsonb`),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    slugUniq: uniqueIndex('restaurants_slug_uniq').on(t.slug),
  }),
)

// ---------- Menu ----------

export const menuCategories = pgTable(
  'menu_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    cloverCategoryId: text('clover_category_id'),
    name: text('name').notNull(),
    displayOrder: integer('display_order').notNull().default(0),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    restaurantIdx: index('menu_categories_restaurant_idx').on(t.restaurantId),
    cloverUniq: uniqueIndex('menu_categories_clover_uniq')
      .on(t.restaurantId, t.cloverCategoryId)
      .where(sql`${t.cloverCategoryId} IS NOT NULL`),
  }),
)

export const menuItems = pgTable(
  'menu_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => menuCategories.id, { onDelete: 'restrict' }),
    cloverItemId: text('clover_item_id'),
    name: text('name').notNull(),
    description: text('description'),
    priceCents: integer('price_cents').notNull(),
    imageUrl: text('image_url'),
    isAvailable: boolean('is_available').notNull().default(true),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    restaurantIdx: index('menu_items_restaurant_idx').on(t.restaurantId),
    categoryIdx: index('menu_items_category_idx').on(t.categoryId),
    cloverUniq: uniqueIndex('menu_items_clover_uniq')
      .on(t.restaurantId, t.cloverItemId)
      .where(sql`${t.cloverItemId} IS NOT NULL`),
  }),
)

export const modifierGroups = pgTable(
  'modifier_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    cloverModifierGroupId: text('clover_modifier_group_id'),
    name: text('name').notNull(),
    minSelections: integer('min_selections').notNull().default(0),
    maxSelections: integer('max_selections').notNull().default(1),
    isRequired: boolean('is_required').notNull().default(false),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    restaurantIdx: index('modifier_groups_restaurant_idx').on(t.restaurantId),
  }),
)

export const modifiers = pgTable(
  'modifiers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    modifierGroupId: uuid('modifier_group_id')
      .notNull()
      .references(() => modifierGroups.id, { onDelete: 'restrict' }),
    cloverModifierId: text('clover_modifier_id'),
    name: text('name').notNull(),
    priceDeltaCents: integer('price_delta_cents').notNull().default(0),
    isAvailable: boolean('is_available').notNull().default(true),
    displayOrder: integer('display_order').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    groupIdx: index('modifiers_group_idx').on(t.modifierGroupId),
    restaurantIdx: index('modifiers_restaurant_idx').on(t.restaurantId),
  }),
)

// Many-to-many: items can attach to multiple modifier groups (e.g., Choice of Meat).
export const itemModifierGroups = pgTable(
  'item_modifier_groups',
  {
    itemId: uuid('item_id')
      .notNull()
      .references(() => menuItems.id, { onDelete: 'cascade' }),
    modifierGroupId: uuid('modifier_group_id')
      .notNull()
      .references(() => modifierGroups.id, { onDelete: 'cascade' }),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    displayOrder: integer('display_order').notNull().default(0),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.itemId, t.modifierGroupId] }),
    restaurantIdx: index('item_modifier_groups_restaurant_idx').on(t.restaurantId),
  }),
)

// ---------- Customers ----------

export const customers = pgTable(
  'customers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    email: text('email'),
    phone: text('phone'),
    name: text('name'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    restaurantIdx: index('customers_restaurant_idx').on(t.restaurantId),
    phoneIdx: index('customers_phone_idx').on(t.restaurantId, t.phone),
    emailIdx: index('customers_email_idx').on(t.restaurantId, t.email),
  }),
)

// ---------- Staff (per-tenant operators) ----------

export const staffUsers = pgTable(
  'staff_users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id').references(() => restaurants.id, { onDelete: 'restrict' }),
    // restaurantId is NULL for super_admin (BWE/Matthew)
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    role: staffRoleEnum('role').notNull().default('staff'),
    name: text('name'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    emailUniq: uniqueIndex('staff_users_email_uniq').on(t.email),
    restaurantIdx: index('staff_users_restaurant_idx').on(t.restaurantId),
  }),
)

// ---------- OTP (passwordless customer auth) ----------

export const otpRequests = pgTable(
  'otp_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    channel: text('channel').notNull(), // 'email' | 'sms'
    target: text('target').notNull(),
    salt: text('salt').notNull(),
    otpHash: text('otp_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    restaurantTargetIdx: index('otp_restaurant_target_idx').on(t.restaurantId, t.target),
  }),
)

// ---------- Orders ----------

export const orders = pgTable(
  'orders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
    cloverOrderId: text('clover_order_id'),
    stripePaymentIntentId: text('stripe_payment_intent_id'),
    customerName: text('customer_name').notNull(),
    customerPhone: text('customer_phone').notNull(),
    customerEmail: text('customer_email'),
    orderType: orderTypeEnum('order_type').notNull().default('pickup'),
    status: orderStatusEnum('status').notNull().default('pending'),
    subtotalCents: integer('subtotal_cents').notNull(),
    taxCents: integer('tax_cents').notNull().default(0),
    totalCents: integer('total_cents').notNull(),
    notes: text('notes'),
    pickupAt: timestamp('pickup_at', { withTimezone: true }),
    placedAt: timestamp('placed_at', { withTimezone: true }).notNull().defaultNow(),
    readyAt: timestamp('ready_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cloverSyncError: text('clover_sync_error'),
    cloverSyncAttempts: integer('clover_sync_attempts').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    restaurantIdx: index('orders_restaurant_idx').on(t.restaurantId),
    statusIdx: index('orders_status_idx').on(t.restaurantId, t.status),
    placedIdx: index('orders_placed_idx').on(t.restaurantId, t.placedAt),
  }),
)

export const orderItems = pgTable(
  'order_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderId: uuid('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    menuItemId: uuid('menu_item_id').references(() => menuItems.id, { onDelete: 'set null' }),
    quantity: integer('quantity').notNull(),
    unitPriceCents: integer('unit_price_cents').notNull(),
    nameSnapshot: text('name_snapshot').notNull(),
    notes: text('notes'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => ({
    orderIdx: index('order_items_order_idx').on(t.orderId),
    restaurantIdx: index('order_items_restaurant_idx').on(t.restaurantId),
  }),
)

export const orderItemModifiers = pgTable(
  'order_item_modifiers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    orderItemId: uuid('order_item_id')
      .notNull()
      .references(() => orderItems.id, { onDelete: 'cascade' }),
    restaurantId: uuid('restaurant_id')
      .notNull()
      .references(() => restaurants.id, { onDelete: 'restrict' }),
    modifierId: uuid('modifier_id').references(() => modifiers.id, { onDelete: 'set null' }),
    nameSnapshot: text('name_snapshot').notNull(),
    priceDeltaCents: integer('price_delta_cents').notNull().default(0),
  },
  (t) => ({
    orderItemIdx: index('oim_order_item_idx').on(t.orderItemId),
    restaurantIdx: index('oim_restaurant_idx').on(t.restaurantId),
  }),
)

// ---------- Audit Log (append-only, immutable) ----------

export const auditLog = pgTable(
  'audit_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    restaurantId: uuid('restaurant_id').references(() => restaurants.id, { onDelete: 'restrict' }),
    actorId: uuid('actor_id'),
    actorType: actorTypeEnum('actor_type').notNull(),
    event: text('event').notNull(),
    payload: jsonb('payload').notNull().default(sql`'{}'::jsonb`),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => ({
    restaurantIdx: index('audit_restaurant_idx').on(t.restaurantId),
    eventIdx: index('audit_event_idx').on(t.event),
    createdIdx: index('audit_created_idx').on(t.createdAt),
  }),
)

// ---------- Relations (for typed query joins) ----------

export const restaurantsRelations = relations(restaurants, ({ many }) => ({
  categories: many(menuCategories),
  items: many(menuItems),
  orders: many(orders),
  customers: many(customers),
}))

export const menuCategoriesRelations = relations(menuCategories, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [menuCategories.restaurantId],
    references: [restaurants.id],
  }),
  items: many(menuItems),
}))

export const menuItemsRelations = relations(menuItems, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [menuItems.restaurantId],
    references: [restaurants.id],
  }),
  category: one(menuCategories, {
    fields: [menuItems.categoryId],
    references: [menuCategories.id],
  }),
  modifierGroups: many(itemModifierGroups),
}))

export const modifierGroupsRelations = relations(modifierGroups, ({ one, many }) => ({
  restaurant: one(restaurants, {
    fields: [modifierGroups.restaurantId],
    references: [restaurants.id],
  }),
  modifiers: many(modifiers),
  items: many(itemModifierGroups),
}))

export const modifiersRelations = relations(modifiers, ({ one }) => ({
  group: one(modifierGroups, {
    fields: [modifiers.modifierGroupId],
    references: [modifierGroups.id],
  }),
  restaurant: one(restaurants, {
    fields: [modifiers.restaurantId],
    references: [restaurants.id],
  }),
}))

export const itemModifierGroupsRelations = relations(itemModifierGroups, ({ one }) => ({
  item: one(menuItems, {
    fields: [itemModifierGroups.itemId],
    references: [menuItems.id],
  }),
  group: one(modifierGroups, {
    fields: [itemModifierGroups.modifierGroupId],
    references: [modifierGroups.id],
  }),
}))

export const ordersRelations = relations(orders, ({ one, many }) => ({
  restaurant: one(restaurants, { fields: [orders.restaurantId], references: [restaurants.id] }),
  customer: one(customers, { fields: [orders.customerId], references: [customers.id] }),
  items: many(orderItems),
}))

export const orderItemsRelations = relations(orderItems, ({ one, many }) => ({
  order: one(orders, { fields: [orderItems.orderId], references: [orders.id] }),
  modifiers: many(orderItemModifiers),
  menuItem: one(menuItems, { fields: [orderItems.menuItemId], references: [menuItems.id] }),
}))

export const orderItemModifiersRelations = relations(orderItemModifiers, ({ one }) => ({
  orderItem: one(orderItems, {
    fields: [orderItemModifiers.orderItemId],
    references: [orderItems.id],
  }),
}))
