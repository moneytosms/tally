import { expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Avatar, avatarColor } from "./Avatar";

it("gives one person the same colour however their name is typed", () => {
  expect(avatarColor(" Asha ")).toBe(avatarColor("asha"));
});

it("never uses an owed or owe colour", () => {
  for (const name of ["Asha", "Ravi", "Meera", "Karthik", "Sam", "Divya", "Farhan", "राहुल"])
    expect(renderToStaticMarkup(createElement(Avatar, { name }))).not.toMatch(/var\(--(moss|clay|owed|owe)\)/);
});
