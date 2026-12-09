// Problem guides and credential explainers. Pages stay noindex until an advisor marks them reviewed.
import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const guides = defineCollection({
  loader: glob({ pattern: "*.md", base: "./src/content/guides" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    problem: z.string().nullable(),
    format: z.string().nullable(),
    short: z.string(),
    reviewed: z.boolean(),
    updated: z.coerce.date(),
  }),
});

const credentials = defineCollection({
  loader: glob({ pattern: "*.md", base: "./src/content/credentials" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    tier: z.enum(["A", "B", "C", "related"]),
    issuer: z.string(),
    short: z.string(),
    reviewed: z.boolean(),
    updated: z.coerce.date(),
  }),
});

export const collections = { guides, credentials };
