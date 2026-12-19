/// <reference types="vitest/globals" />

import { render, screen } from "@testing-library/react";

import { PortalHomeworkExercises } from "@/components/portal-class-files";

describe("PortalHomeworkExercises", () => {
  it("opens each exercise's book at its page in a new tab", () => {
    render(
      <PortalHomeworkExercises
        exercises={[
          { label: "Α1.4.25", page: 95, href: "/api/library/b1#page=95" },
          { label: "Α1.4.26", page: 96, href: "/api/library/b1#page=96" },
        ]}
      />,
    );
    const link = screen.getByRole("link", { name: /Α1\.4\.25/ });
    expect(link).toHaveAttribute("href", "/api/library/b1#page=95");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("title", "Άνοιγμα στη σελίδα 95");
    expect(screen.getAllByRole("link")).toHaveLength(2);
  });

  it("names the list for an assessment's ύλη", () => {
    render(
      <PortalHomeworkExercises
        exercises={[{ label: "Κεφ. Εξισώσεις", page: 10, href: "/api/library/b1#page=10" }]}
        listLabel="Ύλη στο βιβλίο"
      />,
    );
    expect(screen.getByRole("list", { name: "Ύλη στο βιβλίο" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Κεφ\. Εξισώσεις/ })).toHaveAttribute("href", "/api/library/b1#page=10");
  });

  it("shows nothing without exercises", () => {
    const { container } = render(<PortalHomeworkExercises exercises={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
