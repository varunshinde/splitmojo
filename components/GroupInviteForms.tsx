"use client";

import { useMemo, useState } from "react";
import { addGroupMembersForm, createGroupForm } from "@/app/actions";
import { ParticipantPicker, type PickerPerson } from "./ParticipantPicker";
import { CurrencySelect } from "./CurrencySelect";
import { Button, Input, Label, selectClass, textareaClass } from "./ui/ui";

export interface InviteFriend {
  id: string;
  name: string;
  email: string;
  isPlaceholder?: boolean;
}

const GROUP_TYPES = [
  { value: "trip", label: "Trip" },
  { value: "house", label: "House" },
  { value: "apartment", label: "Apartment" },
  { value: "couple", label: "Couple" },
  { value: "other", label: "Other" },
];

function toPickerPeople(friends: InviteFriend[]): PickerPerson[] {
  return friends.map((friend) => ({
    id: friend.id,
    name: friend.name,
    email: friend.email,
    note: friend.isPlaceholder ? "invited" : undefined,
  }));
}

export function CreateGroupForm({ friends }: { friends: InviteFriend[] }) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [otherEmails, setOtherEmails] = useState("");
  const people = useMemo(() => toPickerPeople(friends), [friends]);
  const selectedEmails = friends.filter((friend) => selectedIds.includes(friend.id)).map((friend) => friend.email);
  const inviteEmails = [...selectedEmails, otherEmails].filter(Boolean).join(", ");

  return (
    <form action={createGroupForm} className="space-y-4">
      <input type="hidden" name="inviteEmails" value={inviteEmails} />
      <div>
        <Label htmlFor="name">Group name</Label>
        <Input id="name" name="name" required maxLength={100} placeholder="Trip to Paris" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <Label htmlFor="type">Type</Label>
          <select id="type" name="type" className={`${selectClass} w-full`} defaultValue="trip">
            {GROUP_TYPES.map((type) => (
              <option key={type.value} value={type.value}>
                {type.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label htmlFor="baseCurrency">Base currency</Label>
          <CurrencySelect id="baseCurrency" name="baseCurrency" defaultValue="USD" />
        </div>
      </div>
      <ParticipantPicker
        label="Invite friends"
        people={people}
        selectedIds={selectedIds}
        onChange={setSelectedIds}
        placeholder="Select friends to invite"
        emptyText="No friends yet — invite people by email below."
      />
      <div>
        <Label htmlFor="inviteEmails">Invite members by email (optional)</Label>
        <textarea
          id="inviteEmails"
          rows={2}
          className={textareaClass}
          placeholder="friend@example.com, other@example.com"
          value={otherEmails}
          onChange={(event) => setOtherEmails(event.target.value)}
        />
        <p className="mt-1 text-xs text-neutral-400">
          You can add expenses for invited people right away. They see them, and their balance, once they accept. People without an account see the invitation when they sign up with this email.
        </p>
      </div>
      <Button type="submit" className="min-h-12 w-full sm:w-auto md:min-h-11">
        Create group
      </Button>
    </form>
  );
}

export function InviteMembersForm({ groupId, friends, initialEmail = "" }: { groupId: string; friends: InviteFriend[]; initialEmail?: string }) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // #323: an invite error prefills the typed email (echo cookie) so
  // it can be corrected instead of retyped.
  const [email, setEmail] = useState(initialEmail);
  const people = useMemo(() => toPickerPeople(friends), [friends]);
  const selectedEmails = friends.filter((friend) => selectedIds.includes(friend.id)).map((friend) => friend.email);
  const inviteEmails = [...selectedEmails, email].filter(Boolean).join(", ");
  const canSubmit = selectedIds.length > 0 || email.trim().length > 0;

  return (
    <form action={addGroupMembersForm} className="space-y-4">
      <input type="hidden" name="groupId" value={groupId} />
      <input type="hidden" name="inviteEmails" value={inviteEmails} />
      <ParticipantPicker
        label="Invite friends"
        people={people}
        selectedIds={selectedIds}
        onChange={setSelectedIds}
        placeholder="Select friends to invite"
        emptyText="All your friends are already in this group — invite someone by email below."
      />
      <div>
        <Label htmlFor="member-email">Or invite by email</Label>
        <Input
          id="member-email"
          name="email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="friend@example.com"
        />
      </div>
      <Button type="submit" disabled={!canSubmit} className="min-h-12 w-full sm:w-auto md:min-h-11">
        Send invitation{selectedIds.length > 1 ? "s" : ""}
      </Button>
    </form>
  );
}
