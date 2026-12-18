import express from "express";
import { brandsRouter } from "./modules/catalogue/brands.routed.js";

export const app = express();

app.use(express.json());

app.get("/health", (req, res) => {
  res.json({ status: "ok" });
});


app.use("/api/brands", brandsRouter);
