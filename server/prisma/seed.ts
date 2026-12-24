import { readFile } from "node:fs/promises";
import { Prisma, PrismaClient } from "@prisma/client";

type SeedDish = Prisma.DishUncheckedCreateInput & {
  id: string;
  restaurantId: string;
};

type SeedRestaurant = Omit<Prisma.RestaurantUncheckedCreateInput, "dishes"> & {
  id: string;
  dishes: SeedDish[];
};

type SampleData = {
  restaurants: SeedRestaurant[];
};

type RecordCounts = {
  created: number;
  skipped: number;
  failed: number;
};

type Phase =
  | "dataset loading"
  | "transaction starting"
  | "restaurant processing"
  | "dish processing"
  | "transaction commit"
  | "summary reporting";

const prisma = new PrismaClient();
const summary = {
  restaurants: { created: 0, skipped: 0, failed: 0 } satisfies RecordCounts,
  dishes: { created: 0, skipped: 0, failed: 0 } satisfies RecordCounts,
  datasetFailures: 0,
  transactionFailures: 0,
};

let phase: Phase = "dataset loading";
let currentRecord: string | null = null;
let currentRecordType: "restaurant" | "dish" | null = null;
let transactionCallbackStarted = false;
let transactionCommitted = false;

type RestaurantRecord = Prisma.RestaurantGetPayload<Record<string, never>>;
type DishRecord = Prisma.DishGetPayload<Record<string, never>>;

function sameStringArray(stored: readonly string[], supplied: unknown): boolean {
  return (
    Array.isArray(supplied) &&
    stored.length === supplied.length &&
    stored.every((value, index) => value === supplied[index])
  );
}

function sameDecimal(stored: Prisma.Decimal | null, supplied: unknown): boolean {
  if (supplied === null || supplied === undefined) {
    return stored === null;
  }

  return stored !== null && stored.equals(String(supplied));
}

function sameRestaurant(
  existing: RestaurantRecord,
  sample: Omit<SeedRestaurant, "dishes">,
): boolean {
  return (
    existing.id === sample.id &&
    existing.name === sample.name &&
    existing.description === sample.description &&
    existing.city === sample.city &&
    existing.address === sample.address &&
    sameDecimal(existing.latitude, sample.latitude) &&
    sameDecimal(existing.longitude, sample.longitude) &&
    sameStringArray(existing.cuisine, sample.cuisine) &&
    existing.image === sample.image &&
    sameDecimal(existing.rating, sample.rating) &&
    existing.priceRange === sample.priceRange &&
    existing.isOpen === sample.isOpen &&
    existing.preparationMinutes === sample.preparationMinutes &&
    sameDecimal(existing.deliveryFee, sample.deliveryFee)
  );
}

function sameDish(existing: DishRecord, sample: SeedDish): boolean {
  return (
    existing.id === sample.id &&
    existing.restaurantId === sample.restaurantId &&
    existing.name === sample.name &&
    existing.description === sample.description &&
    existing.category === sample.category &&
    existing.cuisine === sample.cuisine &&
    sameDecimal(existing.price, sample.price) &&
    existing.image === sample.image &&
    existing.dietaryPreference === sample.dietaryPreference &&
    existing.isVegetarian === sample.isVegetarian &&
    existing.isJainSuitable === sample.isJainSuitable &&
    existing.spiceLevel === sample.spiceLevel &&
    existing.preparationMinutes === sample.preparationMinutes &&
    existing.allergensKnown === sample.allergensKnown &&
    sameStringArray(existing.allergens, sample.allergens) &&
    existing.isAvailable === sample.isAvailable
  );
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function seed(): Promise<void> {
  try {
    const contents = await readFile(new URL("./sample-data.json", import.meta.url), "utf8");
    const sampleData = JSON.parse(contents) as SampleData;

    if (!Array.isArray(sampleData.restaurants)) {
      throw new Error("Dataset restaurants must be an array.");
    }

    phase = "transaction starting";
    await prisma.$transaction(async (transaction) => {
      transactionCallbackStarted = true;

      for (const restaurant of sampleData.restaurants) {
        phase = "restaurant processing";
        currentRecord = `restaurant ${restaurant.id}`;
        currentRecordType = "restaurant";

        if (!Array.isArray(restaurant.dishes)) {
          throw new Error(`Restaurant ${restaurant.id} must contain a dishes array.`);
        }

        const { dishes, ...restaurantData } = restaurant;
        const existingRestaurant = await transaction.restaurant.findUnique({
          where: { id: restaurant.id },
        });

        if (existingRestaurant) {
          if (!sameRestaurant(existingRestaurant, restaurantData)) {
            throw new Error(
              `Conflict: restaurant ${restaurant.id} exists with values that differ from the sample.`,
            );
          }
          summary.restaurants.skipped += 1;
        } else {
          await transaction.restaurant.create({ data: restaurantData });
          summary.restaurants.created += 1;
        }

        for (const dish of dishes) {
          phase = "dish processing";
          currentRecord = `dish ${dish.id}`;
          currentRecordType = "dish";

          if (dish.restaurantId !== restaurant.id) {
            throw new Error(`Dish ${dish.id} does not match its parent restaurant.`);
          }

          const existingDish = await transaction.dish.findUnique({
            where: { id: dish.id },
          });

          if (existingDish) {
            if (!sameDish(existingDish, dish)) {
              throw new Error(
                `Conflict: dish ${dish.id} exists with values that differ from the sample.`,
              );
            }
            summary.dishes.skipped += 1;
          } else {
            await transaction.dish.create({ data: dish });
            summary.dishes.created += 1;
          }
        }
      }

      phase = "transaction commit";
      currentRecord = null;
      currentRecordType = null;
    });

    transactionCommitted = true;
    phase = "summary reporting";
    console.info("Seed completed:", JSON.stringify(summary));
  } catch (error) {
    if (transactionCallbackStarted && !transactionCommitted) {
      summary.restaurants.created = 0;
      summary.dishes.created = 0;
    }

    if (currentRecordType === "restaurant") {
      summary.restaurants.failed += 1;
    } else if (currentRecordType === "dish") {
      summary.dishes.failed += 1;
    } else if (phase === "dataset loading") {
      summary.datasetFailures += 1;
    } else {
      summary.transactionFailures += 1;
    }

    console.error(
      `Seed failed during ${phase}${currentRecord ? ` for ${currentRecord}` : ""}: ${errorMessage(error)}`,
    );
    if (transactionCallbackStarted && !transactionCommitted) {
      console.error("Transaction rolled back; no records from this run were committed.");
    } else if (transactionCommitted) {
      console.error("The transaction committed before this reporting failure.");
    } else {
      console.error("No records from this run were committed.");
    }
    console.error("Seed summary:", JSON.stringify(summary));
    process.exitCode = 1;
  } finally {
    try {
      await prisma.$disconnect();
    } catch (error) {
      console.error(`Failed to disconnect Prisma Client: ${errorMessage(error)}`);
      process.exitCode = 1;
    }
  }
}

void seed();
