import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import api from "../../../services/axiosInstance";
import OutStandings from "../OutStandings";

const { showToast } = vi.hoisted(() => ({ showToast: vi.fn() }));
let contactBalance = 0;

vi.mock("../../../store", () => ({
  default: () => ({ showToast }),
}));

vi.mock("../../../services/axiosInstance", () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

beforeEach(() => {
  contactBalance = 0;
  showToast.mockClear();
  api.post.mockClear();
  api.get.mockImplementation((url) => {
    if (url === "/contacts/parties") {
      return Promise.resolve({
        data: { data: [{ _id: "contact-1", name: "Test Party", balance: contactBalance }] },
      });
    }
    if (url === "/bills/contact/contact-1") {
      return Promise.resolve({
        data: {
          data: [{
            _id: "bill-1",
            bill_no: "B-1",
            amount: 100,
            paid_amount: 0,
            return_amount: 0,
            settlement_discount: 0,
          }],
        },
      });
    }
    return Promise.resolve({ data: { data: [] } });
  });
});

const renderSettlement = () =>
  render(
    <MemoryRouter>
      <OutStandings isEmbedded initialContact="contact-1" lockContact />
    </MemoryRouter>,
  );

const WorkflowState = () => {
  const location = useLocation();
  return (
    <output data-testid="workflow-state">
      {JSON.stringify(location.state?.transactionMasterWorkflow)}
    </output>
  );
};

describe("settlement discount entry", () => {
  it("keeps decimal typing and the draft when allocation changes", async () => {
    renderSettlement();
    const discount = await screen.findByRole("textbox", {
      name: "Discount now for bill B-1",
    });
    const row = screen.getByText("B-1").closest("tr");

    fireEvent.change(discount, { target: { value: "5." } });
    expect(discount).toHaveValue("5.");
    fireEvent.change(discount, { target: { value: "5.25" } });
    fireEvent.change(within(row).getByRole("spinbutton"), {
      target: { value: "10" },
    });

    expect(discount).toHaveValue("5.25");
    expect(screen.getByRole("columnheader", { name: "Discount Now" })).toBeInTheDocument();
  });

  it("rejects a discount greater than the bill's remaining due", async () => {
    renderSettlement();
    const discount = await screen.findByRole("textbox", {
      name: "Discount now for bill B-1",
    });

    fireEvent.change(discount, { target: { value: "101" } });
    fireEvent.click(screen.getByRole("button", { name: "Settle Bills" }));

    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith(
        "Discount for bill B-1 exceeds its remaining due",
        "warning",
      );
    });
    expect(api.post).not.toHaveBeenCalled();
  });

  it("keeps the discount when Full has no available payment", async () => {
    renderSettlement();
    const discount = await screen.findByRole("textbox", {
      name: "Discount now for bill B-1",
    });
    const row = screen.getByText("B-1").closest("tr");

    fireEvent.change(discount, { target: { value: "5.25" } });
    fireEvent.click(within(row).getByRole("button", { name: "Full" }));

    expect(discount).toHaveValue("5.25");
    expect(within(row).getByRole("spinbutton")).toHaveValue(null);
    expect(showToast).toHaveBeenCalledWith(
      "Available payment is not enough to settle this bill in full",
      "warning",
    );
  });

  it("uses the payment left after discount when Full has enough balance", async () => {
    contactBalance = 100;
    renderSettlement();
    const discount = await screen.findByRole("textbox", {
      name: "Discount now for bill B-1",
    });
    const row = screen.getByText("B-1").closest("tr");

    fireEvent.change(discount, { target: { value: "5.25" } });
    fireEvent.click(within(row).getByRole("button", { name: "Full" }));

    expect(discount).toHaveValue("5.25");
    expect(within(row).getByRole("spinbutton")).toHaveValue(94.75);
    expect(showToast).not.toHaveBeenCalled();
  });
});

it("returns to the transaction details when settlement is cancelled", async () => {
  const transaction = { _id: "transaction-1", amount: 100 };
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: "/transactions/outstandings",
          state: { transactionMasterReturn: { transaction } },
        },
      ]}
    >
      <Routes>
        <Route path="/transactions/outstandings" element={<OutStandings />} />
        <Route
          path="/masters/transaction-master"
          element={<WorkflowState />}
        />
      </Routes>
    </MemoryRouter>,
  );

  fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

  await waitFor(() => {
    expect(screen.getByTestId("workflow-state")).toHaveTextContent(
      JSON.stringify({ action: "showTransaction", transaction }),
    );
  });
});
