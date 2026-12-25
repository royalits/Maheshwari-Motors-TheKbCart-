import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Input } from "../index";
import { Input as FormInput } from "../FormComponents";

const getDatePickers = () => screen.getAllByLabelText("Pick date");
const getCalendarButtons = () =>
  screen.getAllByRole("button", { name: "Choose date" });

const mockShowPicker = (picker) => {
  const showPicker = vi.fn();
  Object.defineProperty(picker, "showPicker", {
    configurable: true,
    value: showPicker,
  });
  return showPicker;
};

describe("Input date calendar button", () => {
  it("shows a working calendar button by default", () => {
    render(<Input type="date" value="" onChange={vi.fn()} />);
    const showPicker = mockShowPicker(getDatePickers()[0]);

    fireEvent.click(getCalendarButtons()[0]);

    expect(showPicker).toHaveBeenCalledOnce();
  });

  it("keeps the calendar button enabled through the shared form Input", () => {
    render(<FormInput type="date" value="" onChange={vi.fn()} />);
    const showPicker = mockShowPicker(getDatePickers()[0]);

    fireEvent.click(getCalendarButtons()[0]);

    expect(showPicker).toHaveBeenCalledOnce();
  });

  it("opens only its associated picker on each click", () => {
    render(
      <>
        <Input type="date" calendarButton value="2026-10-16" onChange={vi.fn()} />
        <Input type="date" calendarButton value="2026-10-16" onChange={vi.fn()} />
      </>,
    );
    const pickers = getDatePickers();
    const buttons = getCalendarButtons();
    const startShowPicker = mockShowPicker(pickers[0]);
    const endShowPicker = mockShowPicker(pickers[1]);

    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[0]);
    expect(startShowPicker).toHaveBeenCalledTimes(2);
    expect(endShowPicker).not.toHaveBeenCalled();

    fireEvent.click(buttons[1]);
    fireEvent.click(buttons[0]);
    expect(startShowPicker).toHaveBeenCalledTimes(3);
    expect(endShowPicker).toHaveBeenCalledTimes(1);
  });

  it("falls back to focusing and clicking the native input when showPicker is unavailable", () => {
    render(<Input type="date" calendarButton value="" onChange={vi.fn()} />);
    const picker = getDatePickers()[0];
    const focus = vi.spyOn(picker, "focus");
    const click = vi.spyOn(picker, "click");

    fireEvent.click(getCalendarButtons()[0]);

    expect(focus).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
  });

  it("keeps date selection and DD/MM/YYYY display in sync after rerender", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <Input type="date" calendarButton value="2026-10-16" onChange={onChange} />,
    );
    const picker = getDatePickers()[0];

    fireEvent.change(picker, { target: { value: "2026-11-05" } });
    expect(onChange).toHaveBeenCalledWith("2026-11-05", expect.anything());

    rerender(
      <Input type="date" calendarButton value="2026-11-05" onChange={onChange} />,
    );
    expect(screen.getByPlaceholderText("dd/mm/yyyy")).toHaveValue("05/11/2026");

    fireEvent.click(getCalendarButtons()[0]);
    expect(getDatePickers()[0]).toHaveValue("2026-11-05");
  });

  it("changes only the day when a short day value is entered", () => {
    const onChange = vi.fn();
    render(
      <Input
        type="date"
        value="2026-12-23"
        onChange={onChange}
      />,
    );
    const textInput = screen.getByPlaceholderText("dd/mm/yyyy");

    fireEvent.change(textInput, { target: { value: "15" } });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.blur(textInput);
    expect(onChange).toHaveBeenCalledWith("2026-12-15", expect.anything());
  });

  it("does not apply an invalid day to the existing month", () => {
    const onChange = vi.fn();
    render(
      <Input
        type="date"
        value="2026-02-23"
        onChange={onChange}
      />,
    );
    const textInput = screen.getByPlaceholderText("dd/mm/yyyy");

    fireEvent.change(textInput, { target: { value: "31" } });
    fireEvent.blur(textInput);

    expect(onChange).not.toHaveBeenCalled();
  });

  it("opens the picker from keyboard activation of the calendar button", () => {
    render(<Input type="date" calendarButton value="" onChange={vi.fn()} />);
    const showPicker = mockShowPicker(getDatePickers()[0]);

    fireEvent.click(getCalendarButtons()[0], { detail: 0 });

    expect(showPicker).toHaveBeenCalledOnce();
  });
});
