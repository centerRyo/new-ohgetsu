import type { Db } from '../db/client';
import { genres, ingredients } from '../db/schema';

export const findAllGenres = (db: Db) => db.select().from(genres);

export const findAllIngredients = (db: Db) => db.select().from(ingredients);
