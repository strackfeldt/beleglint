"use client"
import dynamic from "next/dynamic"

/** Loaded only on the page that shows it: all guides have the same route and would load it, too. */
export const ApiReference = dynamic(() => import("./openapi-page").then((m) => m.OpenAPIPage))
