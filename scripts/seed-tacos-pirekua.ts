/**
 * Seed: Tacos Pirekua
 *
 * Source of truth: TACOS_PIREKUA_BUILD_SPEC.md, menu tables.
 * Idempotent: looks up the tenant by slug, wipes its menu rows (soft delete is
 * not used here because pre-Clover seed is allowed to be replaced), and reseeds.
 * After Clover sync is configured, this script becomes obsolete — Clover becomes
 * the source of truth.
 *
 * Usage: pnpm seed:tacos-pirekua
 */

import 'dotenv/config'
import { eq } from 'drizzle-orm'
import { db } from '../src/db/client.js'
import {
  restaurants,
  menuCategories,
  menuItems,
  modifierGroups,
  modifiers,
  itemModifierGroups,
  auditLog,
} from '../src/db/schema.js'

const SLUG = 'tacos-pirekua'
const TENANT_NAME = 'Tacos Pirekua'

type SeedModifier = { name: string; priceDeltaCents: number }
type SeedModifierGroup = {
  key: string
  name: string
  minSelections: number
  maxSelections: number
  isRequired: boolean
  modifiers: SeedModifier[]
}
type SeedItem = {
  name: string
  description?: string
  priceCents: number
  modifierGroupKeys?: string[]
  isAvailable?: boolean
}
type SeedCategory = { name: string; items: SeedItem[] }

// --- Modifier groups ---

const CHOICE_OF_MEAT: SeedModifierGroup = {
  key: 'choice-of-meat',
  name: 'Choice of Meat',
  minSelections: 1,
  maxSelections: 1,
  isRequired: true,
  modifiers: [
    { name: 'Asada (Steak)', priceDeltaCents: 0 },
    { name: 'Chorizo (Ground Pork)', priceDeltaCents: 0 },
    { name: 'Barbacoa (Shredded Beef)', priceDeltaCents: 0 },
    { name: 'Pollo (Chicken)', priceDeltaCents: 0 },
    { name: 'Pastor (Spicy Pork)', priceDeltaCents: 0 },
    { name: 'Carnitas (Shredded Pork)', priceDeltaCents: 0 },
    { name: 'Lengua (Beef Tongue)', priceDeltaCents: 75 },
    { name: 'Cabeza (Beef Cheek)', priceDeltaCents: 50 },
    { name: 'Tripa (Beef Tripe)', priceDeltaCents: 75 },
  ],
}

const HARD_TACO_MEAT: SeedModifierGroup = {
  key: 'hard-taco-meat',
  name: 'Choose Filling',
  minSelections: 1,
  maxSelections: 1,
  isRequired: true,
  modifiers: [
    { name: 'Beef', priceDeltaCents: 0 },
    { name: 'Chicken', priceDeltaCents: 0 },
    { name: 'Potato', priceDeltaCents: 0 },
  ],
}

const TAQUITO_FILLING: SeedModifierGroup = {
  key: 'taquito-filling',
  name: 'Choose Filling',
  minSelections: 1,
  maxSelections: 1,
  isRequired: true,
  modifiers: [
    { name: 'Beef', priceDeltaCents: 0 },
    { name: 'Chicken', priceDeltaCents: 0 },
  ],
}

const ENCHILADA_SAUCE: SeedModifierGroup = {
  key: 'enchilada-sauce',
  name: 'Sauce',
  minSelections: 1,
  maxSelections: 1,
  isRequired: true,
  modifiers: [
    { name: 'Green Sauce', priceDeltaCents: 0 },
    { name: 'Red Sauce', priceDeltaCents: 0 },
  ],
}

const TAMALE_FLAVOR: SeedModifierGroup = {
  key: 'tamale-flavor',
  name: 'Tamale Flavor',
  minSelections: 1,
  maxSelections: 1,
  isRequired: true,
  modifiers: [
    { name: 'Pork in Red Sauce', priceDeltaCents: 0 },
    { name: 'Chicken in Green Sauce', priceDeltaCents: 0 },
    { name: 'Cheese with Onion, Tomatoes, Jalapeños', priceDeltaCents: 0 },
  ],
}

const BREAKFAST_PROTEIN: SeedModifierGroup = {
  key: 'breakfast-protein',
  name: 'Breakfast Protein',
  minSelections: 1,
  maxSelections: 1,
  isRequired: true,
  modifiers: [
    { name: 'Bacon', priceDeltaCents: 0 },
    { name: 'Ham', priceDeltaCents: 0 },
    { name: 'Sausage', priceDeltaCents: 0 },
    { name: 'Chorizo', priceDeltaCents: 0 },
    { name: 'Choice of Meat (see Meat Options)', priceDeltaCents: 0 },
  ],
}

const NACHO_CHEESE_STYLE: SeedModifierGroup = {
  key: 'nacho-cheese-style',
  name: 'Cheese Style',
  minSelections: 0,
  maxSelections: 1,
  isRequired: false,
  modifiers: [
    { name: 'Cheese Sauce', priceDeltaCents: 0 },
    { name: 'Mozzarella', priceDeltaCents: 0 },
  ],
}

const JARRITOS_FLAVOR: SeedModifierGroup = {
  key: 'jarritos-flavor',
  name: 'Jarritos Flavor',
  minSelections: 1,
  maxSelections: 1,
  isRequired: true,
  modifiers: [
    { name: 'Mandarina', priceDeltaCents: 0 },
    { name: 'Tamarindo', priceDeltaCents: 0 },
    { name: 'Lima-Limón', priceDeltaCents: 0 },
    { name: 'Fresa', priceDeltaCents: 0 },
    { name: 'Piña', priceDeltaCents: 0 },
    { name: 'Jamaica', priceDeltaCents: 0 },
  ],
}

const CANNED_SODA_FLAVOR: SeedModifierGroup = {
  key: 'canned-soda-flavor',
  name: 'Canned Soda',
  minSelections: 1,
  maxSelections: 1,
  isRequired: true,
  modifiers: [
    { name: 'Coke', priceDeltaCents: 0 },
    { name: 'Pepsi', priceDeltaCents: 0 },
    { name: 'Sprite', priceDeltaCents: 0 },
    { name: 'Dr Pepper', priceDeltaCents: 0 },
  ],
}

const MODIFIER_GROUPS: SeedModifierGroup[] = [
  CHOICE_OF_MEAT,
  HARD_TACO_MEAT,
  TAQUITO_FILLING,
  ENCHILADA_SAUCE,
  TAMALE_FLAVOR,
  BREAKFAST_PROTEIN,
  NACHO_CHEESE_STYLE,
  JARRITOS_FLAVOR,
  CANNED_SODA_FLAVOR,
]

// --- Categories + items ---

const CATEGORIES: SeedCategory[] = [
  {
    name: 'Tacos',
    items: [
      {
        name: 'Street Tacos',
        description: 'Choice of Meat, Onion, Cilantro',
        priceCents: 300,
        modifierGroupKeys: ['choice-of-meat'],
      },
      {
        name: 'Tacos Lengua o Tripa',
        description: 'Beef Tongue or Tripe, Onion, Cilantro',
        priceCents: 375,
      },
      {
        name: 'Tacos Cabeza',
        description: 'Beef Cheek, Onion, Cilantro',
        priceCents: 325,
      },
      {
        name: 'Fish Tacos',
        description: 'Fish, Tartar Sauce, Onion, Cilantro, Tomatoes, Cabbage',
        priceCents: 400,
      },
      {
        name: 'Hard Tacos',
        description: 'Choose Beef, Chicken, or Potato. Lettuce, Tomatoes, Cheese, Sour Cream',
        priceCents: 275,
        modifierGroupKeys: ['hard-taco-meat'],
      },
      {
        name: 'Taquitos "Rolled Tacos"',
        description: 'Beef or Chicken. Lettuce, Tomatoes, Cheese, Sour Cream',
        priceCents: 650,
        modifierGroupKeys: ['taquito-filling'],
      },
      {
        name: 'Tacos Dorados o Quesabirrias (with Cheese)',
        description: 'Crispy taco with cheese',
        priceCents: 400,
      },
      {
        name: 'Tacos Dorados o Quesabirrias (no Cheese)',
        description: 'Crispy taco, no cheese',
        priceCents: 350,
      },
      {
        name: 'Consomé',
        description: 'Side of consomé broth',
        priceCents: 100,
      },
    ],
  },
  {
    name: 'Burritos',
    items: [
      {
        name: 'Burrito Regular',
        description: 'Choice of Meat, Beans, Rice, Onion, Cilantro',
        priceCents: 800,
        modifierGroupKeys: ['choice-of-meat'],
      },
      {
        name: 'Wet Burrito',
        description: 'Choice of Meat, Beans, Rice, Onion, Cilantro, covered in Enchilada Sauce and Cheese',
        priceCents: 950,
        modifierGroupKeys: ['choice-of-meat'],
      },
      {
        name: 'Burrito Chile Relleno',
        description: 'Rice, Beans, Chile Relleno, Cheese',
        priceCents: 900,
      },
      {
        name: 'Veggie Burrito',
        description: 'Beans, Rice, Lettuce, Onion, Cilantro, Cheese, Sour Cream',
        priceCents: 675,
      },
      {
        name: 'Fish Burrito',
        description: 'Fish, Tartar Sauce, Cabbage, Onion, Cilantro, Tomato',
        priceCents: 900,
      },
      {
        name: 'Chile Verde Burrito',
        description: 'Rice, Beans, Pork in Green Sauce, Cheese',
        priceCents: 850,
      },
      {
        name: 'Chimichanga',
        description: 'Choice of Meat, Beans, Rice, Onion, Cilantro. Side: Lettuce, Tomato, Sour Cream',
        priceCents: 900,
        modifierGroupKeys: ['choice-of-meat'],
      },
      {
        name: 'Beans & Cheese Burrito',
        description: 'Beans and cheese',
        priceCents: 425,
      },
      {
        name: 'Lengua Burrito',
        description: 'Beef Tongue, Beans, Rice, Onion, Cilantro',
        priceCents: 950,
      },
      {
        name: 'Cabeza Burrito',
        description: 'Beef Cheek, Beans, Rice, Onion, Cilantro',
        priceCents: 900,
      },
      {
        name: 'Breakfast Burrito',
        description: 'Egg, Potatoes, Cheese, and your choice of protein',
        priceCents: 750,
        modifierGroupKeys: ['breakfast-protein'],
      },
      {
        name: 'Machaca Burrito',
        description: 'Bell Pepper, Onion, Tomato, Shredded Beef, Egg, Cheese, Beans',
        priceCents: 900,
      },
    ],
  },
  {
    name: 'Tortas & House Specials',
    items: [
      {
        name: 'Torta',
        description: 'Choice of Meat, Beans, Lettuce, Tomato, Guacamole',
        priceCents: 900,
        modifierGroupKeys: ['choice-of-meat'],
      },
      {
        name: 'Lengua Torta',
        description: 'Beef Tongue torta',
        priceCents: 1000,
      },
      {
        name: 'Cabeza Torta',
        description: 'Beef Cheek torta',
        priceCents: 950,
      },
      {
        name: 'Tortas Ahogadas',
        description: 'Beans, Carnitas, Special Spicy Sauce, Onion',
        priceCents: 950,
      },
      {
        name: 'Pambazos',
        description: 'Beans, Potato, Chorizo, Lettuce, Cheese, Sour Cream, Enchilada Sauce on Bread',
        priceCents: 900,
      },
    ],
  },
  {
    name: 'Nachos',
    items: [
      {
        name: 'Nachos (Basic)',
        description: 'Chips with cheese sauce or mozzarella',
        priceCents: 200,
        modifierGroupKeys: ['nacho-cheese-style'],
      },
      {
        name: 'Veggie Nachos',
        description: 'Beans, Onion, Cilantro, Tomato, Sour Cream, Guacamole',
        priceCents: 850,
      },
      {
        name: 'Meat Nachos',
        description: 'Choice of Meat, Beans, Onion, Cilantro, Tomato, Sour Cream, Guacamole',
        priceCents: 1050,
        modifierGroupKeys: ['choice-of-meat'],
      },
    ],
  },
  {
    name: 'Taco Salads',
    items: [
      {
        name: 'Taco Salad',
        description: 'Chips, Choice of Meat, Beans, Tomatoes, Onion, Cilantro, Cheese, Sour Cream, Sauce',
        priceCents: 950,
        modifierGroupKeys: ['choice-of-meat'],
      },
      {
        name: 'Meatless Taco Salad',
        description: 'Taco salad without meat',
        priceCents: 750,
      },
    ],
  },
  {
    name: 'Enchiladas',
    items: [
      {
        name: 'Enchiladas (3)',
        description: '3 Enchiladas with Rice, Beans, Lettuce, Tomato, Sour Cream. Green or Red Sauce.',
        priceCents: 1299,
        modifierGroupKeys: ['enchilada-sauce'],
      },
    ],
  },
  {
    name: 'Quesadillas',
    items: [
      {
        name: 'Cheese Quesadilla',
        description: 'Flour tortilla with cheese',
        priceCents: 600,
      },
      {
        name: 'Meat Quesadilla',
        description: 'Choice of Meat, Lettuce, Tomato, Sour Cream',
        priceCents: 950,
        modifierGroupKeys: ['choice-of-meat'],
      },
    ],
  },
  {
    name: 'Tamales',
    items: [
      {
        name: 'Tamale (Each)',
        description: 'Pork in Red Sauce, Chicken in Green Sauce, or Cheese with Onion, Tomato, Jalapeños',
        priceCents: 325,
        modifierGroupKeys: ['tamale-flavor'],
      },
      {
        name: 'Tamales (Dozen)',
        description: 'A dozen tamales — mix at counter on pickup',
        priceCents: 3000,
      },
    ],
  },
  {
    name: 'Kids Menu',
    items: [
      {
        name: 'Kids Beans & Cheese Burrito',
        description: 'Beans and cheese, kid-size',
        priceCents: 425,
      },
      {
        name: 'Kids Cheese Quesadilla',
        description: 'Cheese quesadilla, kid-size',
        priceCents: 350,
      },
    ],
  },
  {
    name: 'Sides',
    items: [
      { name: 'Chips & Salsa', priceCents: 400 },
      { name: 'Chips & Guacamole', priceCents: 550 },
      { name: 'Chips Only', priceCents: 250 },
      { name: 'Salsa Only', priceCents: 200 },
      { name: 'Rice (12 oz)', priceCents: 350 },
      { name: 'Beans (12 oz)', priceCents: 350 },
      { name: 'Guacamole (2 oz)', priceCents: 150 },
      { name: 'Guacamole (4 oz)', priceCents: 275 },
    ],
  },
  {
    name: 'Desserts',
    items: [
      {
        name: 'Flan Napolitano',
        description: 'Classic Mexican flan',
        priceCents: 375,
      },
    ],
  },
  {
    name: 'Drinks',
    items: [
      {
        name: 'Jarritos',
        description: 'Authentic Mexican soda',
        priceCents: 275,
        modifierGroupKeys: ['jarritos-flavor'],
      },
      {
        name: 'Mexican Coke',
        description: 'Mexican-bottled Coca-Cola with cane sugar',
        priceCents: 300,
      },
      {
        name: 'Canned Soda',
        description: 'Coke, Pepsi, Sprite, or Dr Pepper',
        priceCents: 150,
        modifierGroupKeys: ['canned-soda-flavor'],
      },
      {
        name: 'Horchata (20 oz)',
        description: 'Creamy rice and cinnamon agua fresca',
        priceCents: 325,
      },
      {
        name: 'Jamaica (20 oz)',
        description: 'Hibiscus flower agua fresca',
        priceCents: 325,
      },
      {
        name: 'Bottled Water',
        description: '',
        priceCents: 150,
      },
    ],
  },
]

async function run() {
  const host = new URL(process.env.DATABASE_URL ?? '').host
  console.warn(`Seeding Tacos Pirekua against: ${host}`)

  // 1. Upsert tenant
  let tenant = (await db.select().from(restaurants).where(eq(restaurants.slug, SLUG)).limit(1))[0]
  if (!tenant) {
    ;[tenant] = await db
      .insert(restaurants)
      .values({
        slug: SLUG,
        name: TENANT_NAME,
        timezone: 'America/Los_Angeles',
        config: {
          tagline: 'Authentic Mexican Flavor',
          city: 'Springfield',
          state: 'OR',
        },
      })
      .returning()
    console.warn(`Created tenant ${tenant!.id}`)
  } else {
    console.warn(`Found existing tenant ${tenant.id}`)
  }

  // 2. Wipe + reseed modifier groups, modifiers, categories, items, links.
  //    Hard delete pre-Clover seed data — it's intentionally replaceable.
  await db.delete(itemModifierGroups).where(eq(itemModifierGroups.restaurantId, tenant!.id))
  await db.delete(modifiers).where(eq(modifiers.restaurantId, tenant!.id))
  await db.delete(modifierGroups).where(eq(modifierGroups.restaurantId, tenant!.id))
  await db.delete(menuItems).where(eq(menuItems.restaurantId, tenant!.id))
  await db.delete(menuCategories).where(eq(menuCategories.restaurantId, tenant!.id))
  console.warn('Cleared existing seed data')

  // 3. Insert modifier groups + modifiers
  const groupIdByKey = new Map<string, string>()
  for (const [i, g] of MODIFIER_GROUPS.entries()) {
    const [row] = await db
      .insert(modifierGroups)
      .values({
        restaurantId: tenant!.id,
        name: g.name,
        minSelections: g.minSelections,
        maxSelections: g.maxSelections,
        isRequired: g.isRequired,
        displayOrder: i,
      })
      .returning()
    groupIdByKey.set(g.key, row!.id)
    for (const [j, m] of g.modifiers.entries()) {
      await db.insert(modifiers).values({
        restaurantId: tenant!.id,
        modifierGroupId: row!.id,
        name: m.name,
        priceDeltaCents: m.priceDeltaCents,
        displayOrder: j,
      })
    }
  }
  console.warn(`Inserted ${MODIFIER_GROUPS.length} modifier groups`)

  // 4. Insert categories + items + links
  let itemCount = 0
  for (const [ci, cat] of CATEGORIES.entries()) {
    const [catRow] = await db
      .insert(menuCategories)
      .values({
        restaurantId: tenant!.id,
        name: cat.name,
        displayOrder: ci,
      })
      .returning()
    for (const [ii, item] of cat.items.entries()) {
      const [itemRow] = await db
        .insert(menuItems)
        .values({
          restaurantId: tenant!.id,
          categoryId: catRow!.id,
          name: item.name,
          description: item.description ?? null,
          priceCents: item.priceCents,
          isAvailable: item.isAvailable ?? true,
          displayOrder: ii,
        })
        .returning()
      itemCount += 1
      for (const [gi, key] of (item.modifierGroupKeys ?? []).entries()) {
        const gid = groupIdByKey.get(key)
        if (!gid) throw new Error(`Unknown modifier group key: ${key}`)
        await db.insert(itemModifierGroups).values({
          itemId: itemRow!.id,
          modifierGroupId: gid,
          restaurantId: tenant!.id,
          displayOrder: gi,
        })
      }
    }
  }
  console.warn(`Inserted ${CATEGORIES.length} categories, ${itemCount} items`)

  // 5. Audit
  await db.insert(auditLog).values({
    restaurantId: tenant!.id,
    actorType: 'system',
    event: 'tenant.menu.seeded',
    payload: { source: 'TACOS_PIREKUA_BUILD_SPEC.md', categories: CATEGORIES.length, items: itemCount },
  })

  console.warn('✓ Seed complete')
  process.exit(0)
}

run().catch((err) => {
  console.error('Seed failed:', err)
  process.exit(1)
})
